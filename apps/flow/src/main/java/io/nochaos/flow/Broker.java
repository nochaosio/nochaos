package io.nochaos.flow;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.apache.kafka.clients.admin.*;
import org.apache.kafka.clients.producer.*;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.StringSerializer;
import org.apache.flink.connector.kafka.source.KafkaSource;
import org.apache.flink.connector.kafka.source.enumerator.initializer.OffsetsInitializer;
import org.apache.flink.connector.kafka.source.reader.deserializer.KafkaRecordDeserializationSchema;
import org.apache.flink.api.common.typeinfo.TypeInformation;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.util.Collector;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

/** Data and transactional filter barriers share an ordered log in each partition. */
final class Broker {
    static final String TOPIC=System.getenv().getOrDefault("FLOW_TOPIC","flow-telemetry-v1");
    static final int PARTITIONS=Integer.parseInt(System.getenv().getOrDefault("FLOW_PARTITIONS","1"));
    static final int PARALLELISM=Integer.parseInt(System.getenv().getOrDefault("FLOW_PARALLELISM","1"));
    static final String ADDRESS=System.getenv().getOrDefault("KAFKA_BOOTSTRAP","kafka:9092");
    private static KafkaProducer<String,String> producer,rules;
    /** Topic retention: a day and 2 GiB per partition by default; a deployment may keep a shorter buffer. */
    static String env(String name,String fallback){return System.getenv().getOrDefault(name,fallback);}
    static Admin admin(){return Admin.create(Map.of("bootstrap.servers",ADDRESS,"request.timeout.ms","5000","default.api.timeout.ms","15000"));}
    static void initialize() throws Exception {
        try(var admin=admin()){
            try{admin.createTopics(List.of(new NewTopic(TOPIC,PARTITIONS,(short)Integer.parseInt(System.getenv().getOrDefault("FLOW_REPLICATION","1")))
                .configs(Map.of("retention.ms",env("FLOW_RETENTION_MS","86400000"),"retention.bytes",env("FLOW_RETENTION_BYTES","2147483648"),"segment.bytes",env("FLOW_SEGMENT_BYTES","134217728"))))).all().get(20,TimeUnit.SECONDS);}
            catch(ExecutionException e){if(!(e.getCause() instanceof org.apache.kafka.common.errors.TopicExistsException))throw e;}
            int actual=admin.describeTopics(List.of(TOPIC)).allTopicNames().get().get(TOPIC).partitions().size();
            if(actual!=PARTITIONS)throw new IllegalStateException("Incompatible partitions: "+actual+" existing, "+PARTITIONS+" configured. Use another topic; do not change active sessions.");
        }
        var props=new Properties();props.put("bootstrap.servers",ADDRESS);props.put("acks","all");props.put("enable.idempotence","true");props.put("delivery.timeout.ms","15000");props.put("request.timeout.ms","5000");props.put("max.block.ms","10000");props.put("linger.ms","5");props.put("batch.size","131072");props.put("compression.type","lz4");
        producer=new KafkaProducer<>(props,new StringSerializer(),new StringSerializer());
        if(!System.getenv().getOrDefault("FLOW_ROLE","all").equals("api")){
            props.put("transactional.id","flow-rules-"+UUID.randomUUID());props.put("transaction.timeout.ms","30000");
            rules=new KafkaProducer<>(props,new StringSerializer(),new StringSerializer());rules.initTransactions();
        }
    }
    static void events(List<ObjectNode> rows)throws Exception {
        if(producer==null)return;
        var sends=new ArrayList<Future<RecordMetadata>>();
        for(var row:rows){var envelope=Server.JSON.createObjectNode().put("kind","event");envelope.set("row",row);
            // Event identity spreads a hot service across partitions. Stateful queries repartition in Flink.
            sends.add(producer.send(new ProducerRecord<>(TOPIC,row.path("event_id").asText(),envelope.toString())));}
        for(var sent:sends)sent.get(20,TimeUnit.SECONDS);
    }
    /** Publishes one versioned selector to every partition inside a single transaction. */
    static synchronized Map<Integer,Long> rule(String session,int version,Selector selector)throws Exception {
        var offsets=new TreeMap<Integer,Long>();rules.beginTransaction();
        try{
            var sends=new ArrayList<Future<RecordMetadata>>();
            var n=selector.json(Server.JSON.createObjectNode().put("kind","rule").put("session",session).put("version",version));
            for(int partition=0;partition<PARTITIONS;partition++)sends.add(rules.send(new ProducerRecord<>(TOPIC,partition,null,n.toString())));
            for(var sent:sends){var m=sent.get(20,TimeUnit.SECONDS);offsets.put(m.partition(),m.offset());}
            rules.commitTransaction();return offsets;
        }catch(Exception e){try{rules.abortTransaction();}catch(Exception ignored){}throw e;}
    }
    static Map<Integer,Long> offsets(boolean earliest)throws Exception {
        try(var admin=admin()){
            var request=new HashMap<TopicPartition,OffsetSpec>();for(int p=0;p<PARTITIONS;p++)request.put(new TopicPartition(TOPIC,p),earliest?OffsetSpec.earliest():OffsetSpec.latest());
            var result=new TreeMap<Integer,Long>();admin.listOffsets(request).all().get(20,TimeUnit.SECONDS).forEach((p,o)->result.put(p.partition(),o.offset()));return result;
        }
    }
    /** First offset at or after a wall-clock instant per partition; partitions without such
     * records use their end offset. This lets a capture start a few seconds in the past. */
    static Map<Integer,Long> offsetsAt(long timestampMs)throws Exception {
        try(var admin=admin()){
            var request=new HashMap<TopicPartition,OffsetSpec>();for(int p=0;p<PARTITIONS;p++)request.put(new TopicPartition(TOPIC,p),OffsetSpec.forTimestamp(timestampMs));
            var found=admin.listOffsets(request).all().get(20,TimeUnit.SECONDS);var latest=offsets(false);var earliest=offsets(true);
            var result=new TreeMap<Integer,Long>();
            for(int p=0;p<PARTITIONS;p++){var info=found.get(new TopicPartition(TOPIC,p));long offset=info==null||info.offset()<0?latest.get(p):info.offset();result.put(p,Math.max(earliest.get(p),Math.min(offset,latest.get(p))));}
            return result;
        }
    }
    static long offset(boolean earliest)throws Exception{return offsets(earliest).get(0);}
    static KafkaSource<String> source(Map<Integer,Long> offsets,String group){
        var positions=new HashMap<TopicPartition,Long>();offsets.forEach((p,o)->positions.put(new TopicPartition(TOPIC,p),o));
        return KafkaSource.<String>builder().setBootstrapServers(ADDRESS).setPartitions(new HashSet<>(positions.keySet())).setGroupId(group)
            .setStartingOffsets(OffsetsInitializer.offsets(positions,org.apache.kafka.clients.consumer.OffsetResetStrategy.NONE))
            .setDeserializer(new Decoder()).setProperty("isolation.level","read_committed").setProperty("commit.offsets.on.checkpoint","true").build();
    }
    static Map<Integer,Long> parseOffsets(com.fasterxml.jackson.databind.JsonNode n){var result=new TreeMap<Integer,Long>();n.properties().forEach(e->result.put(Integer.parseInt(e.getKey()),e.getValue().asLong()));return result;}
    static final class Decoder implements KafkaRecordDeserializationSchema<String> {
        public void deserialize(ConsumerRecord<byte[],byte[]> r,Collector<String> out)throws java.io.IOException {
            var n=(ObjectNode)Server.JSON.readTree(new String(r.value(),StandardCharsets.UTF_8));n.put("broker_timestamp",r.timestamp());n.put("offset",r.offset());n.put("partition",r.partition());n.put("bytes",r.value().length);out.collect(n.toString());
        }
        public TypeInformation<String> getProducedType(){return Types.STRING;}
    }
}
