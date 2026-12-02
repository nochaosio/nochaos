package io.nochaos.flow;

import com.fasterxml.jackson.databind.JsonNode;
import org.apache.flink.table.api.*;
import org.apache.flink.types.Row;
import org.apache.flink.util.CloseableIterator;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.apache.flink.core.execution.JobClient;

/** A fresh, bounded Flink job and catalog per execution. No external connectors. */
public final class Engine {
    public static final int MAX_ROWS = 64;
    public static final String VERSION = "2.2.1";
    /** Base telemetry columns, shared by batch and streaming. Correlation fields are first-class
     * so a debugger can join signals by trace without JSON extraction. */
    public static final String[] BASE_FIELDS={"event_id","event_time","service","signal","metric","value","duration_ms","status_code","environment","attributes","trace_id","span_id","severity","span_status","body"};
    public static final int BASE=BASE_FIELDS.length;
    public static final Set<String> COLUMNS=Set.of(BASE_FIELDS);
    public static final org.apache.flink.table.types.DataType SCHEMA = DataTypes.ROW(
        DataTypes.FIELD("event_id", DataTypes.STRING()),
        DataTypes.FIELD("event_time", DataTypes.TIMESTAMP(3)),
        DataTypes.FIELD("service", DataTypes.STRING()),
        DataTypes.FIELD("signal", DataTypes.STRING()),
        DataTypes.FIELD("metric", DataTypes.STRING()),
        DataTypes.FIELD("value", DataTypes.DOUBLE()),
        DataTypes.FIELD("duration_ms", DataTypes.DOUBLE()),
        DataTypes.FIELD("status_code", DataTypes.INT()),
        DataTypes.FIELD("environment", DataTypes.STRING()),
        DataTypes.FIELD("attributes", DataTypes.STRING()),
        DataTypes.FIELD("trace_id", DataTypes.STRING()),
        DataTypes.FIELD("span_id", DataTypes.STRING()),
        DataTypes.FIELD("severity", DataTypes.STRING()),
        DataTypes.FIELD("span_status", DataTypes.STRING()),
        DataTypes.FIELD("body", DataTypes.STRING())
    );

    static String validateSQL(String sql) {
        if (sql == null || sql.isBlank() || sql.length() > 8000) throw new IllegalArgumentException("Use a query of 1 to 8000 characters.");
        // sqlQuery below parses one query operation, rather than executing DDL/DML.
        return sql.strip();
    }
    static String text(JsonNode node, String field, String fallback) {
        if (!node.hasNonNull(field)) return fallback;
        if (!node.get(field).isTextual() || node.get(field).asText().length() > 2000) throw new IllegalArgumentException(field + " must be text of up to 2000 characters.");
        return node.get(field).asText();
    }
    static Double number(JsonNode node, String field) {
        if (!node.hasNonNull(field)) return null;
        if (!node.get(field).isNumber() || !Double.isFinite(node.get(field).asDouble())) throw new IllegalArgumentException(field + " must be a finite number.");
        return node.get(field).asDouble();
    }
    static List<Row> inputRows(JsonNode input) { return inputRows(input, MAX_ROWS); }
    static List<Row> inputRows(JsonNode input, int limit) {
        if (input == null || !input.isArray() || input.isEmpty() || input.size() > limit) throw new IllegalArgumentException("Send 1 to "+limit+" records in rows.");
        List<Row> rows = new ArrayList<>();
        int index = 0;
        for (JsonNode n : input) rows.add(row(n, ++index));
        return rows;
    }
    /** One normalized event as a Flink row with the base columns, validating types. */
    static Row row(JsonNode n, int index) {
        if (!n.isObject()) throw new IllegalArgumentException("Each record must be a JSON object.");
        String timestamp = text(n, "event_time", Instant.now().toString());
        LocalDateTime time;
        try { time = LocalDateTime.ofInstant(Instant.parse(timestamp), ZoneOffset.UTC); }
        catch (Exception e) { throw new IllegalArgumentException("event_time must be ISO 8601 UTC, for example 2026-11-04T12:00:00Z."); }
        Double status = number(n, "status_code");
        if (status != null && (status != Math.rint(status) || status < 0 || status > 999)) throw new IllegalArgumentException("status_code must be an integer between 0 and 999.");
        JsonNode attrs = n.get("attributes");
        if (attrs != null && !attrs.isObject()) throw new IllegalArgumentException("attributes must be a JSON object.");
        return Row.of(text(n,"event_id","input-"+index), time, text(n,"service","unknown"), text(n,"signal","span"),
            text(n,"metric","request"), number(n,"value"), number(n,"duration_ms"), status == null ? null : status.intValue(),
            text(n,"environment","local"), attrs == null ? "{}" : attrs.toString(),
            text(n,"trace_id",null), text(n,"span_id",null), text(n,"severity",null), text(n,"span_status",null), clip(n,"body",4000));
    }
    /** Free text such as a log body: kept, but clipped so one event cannot dominate the preview. */
    static String clip(JsonNode n,String field,int max){
        if(!n.hasNonNull(field))return null;String v=n.get(field).isTextual()?n.get(field).asText():n.get(field).toString();return v.length()>max?v.substring(0,max):v;
    }
    public Map<String,Object> run(JsonNode request, AtomicReference<JobClient> activeJob) throws Exception {
        return run(request, activeJob, MAX_ROWS);
    }
    Map<String,Object> run(JsonNode request, AtomicReference<JobClient> activeJob, int limit) throws Exception {
        if (!request.isObject() || !request.path("sql").isTextual()) throw new IllegalArgumentException("Send an object with sql and rows.");
        String sql = validateSQL(request.get("sql").asText());
        List<Row> input = inputRows(request.get("rows"), limit);
        long start = System.nanoTime();
        var streamEnv=batchEnvironment();
        streamEnv.setRuntimeMode(org.apache.flink.api.common.RuntimeExecutionMode.BATCH);streamEnv.setParallelism(1);
        var env=org.apache.flink.table.api.bridge.java.StreamTableEnvironment.create(streamEnv,EnvironmentSettings.inBatchMode());
        env.getConfig().set("parallelism.default", "1");
        env.getConfig().set("execution.batch.adaptive.auto-parallelism.enabled", "false");
        env.getConfig().set("taskmanager.memory.network.min", "512mb");
        env.getConfig().set("taskmanager.memory.network.max", "512mb");
        env.getConfig().set("taskmanager.numberOfTaskSlots", "1");
        env.getConfig().set("rest.bind-address", "127.0.0.1");
        env.getConfig().set("rest.bind-port", "0");
        env.getConfig().set("table.exec.resource.default-parallelism", "1");
        Percentile.register(env);
        var type=new org.apache.flink.api.java.typeutils.RowTypeInfo(
            java.util.Arrays.copyOf(Continuous.TYPE.getFieldTypes(),BASE),java.util.Arrays.copyOf(Continuous.FIELDS,BASE));
        env.createTemporaryView("telemetry",env.fromDataStream(streamEnv.fromCollection(input,type)));
        // sqlQuery only accepts queries; no CREATE, INSERT, DROP, scripts or UDF deployment.
        Table query = env.sqlQuery(sql);
        String plan = query.explain();
        List<String> columns = query.getResolvedSchema().getColumnNames();
        List<Map<String,Object>> output = new ArrayList<>();
        TableResult result = query.execute();
        result.getJobClient().ifPresent(activeJob::set);
        boolean truncated = false;
        try (CloseableIterator<Row> iterator = result.collect()) {
            while (iterator.hasNext()) {
                Row row = iterator.next();
                if (output.size() >= 200) { truncated = true; break; }
                Map<String,Object> record = new LinkedHashMap<>();
                for (int i=0;i<columns.size();i++) record.put(columns.get(i), jsonValue(row.getField(i)));
                output.add(record);
            }
        }
        Map<String,Object> response = new LinkedHashMap<>();
        response.put("engine", "Apache Flink"); response.put("version", VERSION);
        response.put("mode", "bounded-batch"); response.put("job_id", activeJob.get() == null ? null : activeJob.get().getJobID().toString());
        response.put("input_count", input.size()); response.put("output_count", output.size());
        response.put("columns",columns); response.put("rows",output); response.put("plan",plan);
        response.put("elapsed_ms", (System.nanoTime()-start)/1_000_000); response.put("truncated",truncated);
        return response;
    }
    /** One warm MiniCluster for all bounded queries: a batch over a few hundred events no longer pays
     * for a cluster start on every run. Falls back to a per-run local cluster if it cannot start. */
    private static volatile org.apache.flink.runtime.minicluster.MiniCluster warm;
    private static java.net.URI warmRest;
    static synchronized org.apache.flink.streaming.api.environment.StreamExecutionEnvironment batchEnvironment(){
        if(!System.getenv().getOrDefault("FLOW_WARM_BATCH","1").equals("0")){
            try{
                if(warm==null){
                    var cfg=new org.apache.flink.configuration.Configuration();
                    cfg.setString("rest.bind-address","127.0.0.1");cfg.setString("rest.bind-port","0");cfg.setString("parallelism.default","1");
                    cfg.setString("taskmanager.numberOfTaskSlots","1");cfg.setString("taskmanager.memory.network.min","128mb");cfg.setString("taskmanager.memory.network.max","128mb");
                    cfg.setString("execution.batch.adaptive.auto-parallelism.enabled","false");
                    var cluster=new org.apache.flink.runtime.minicluster.MiniCluster(new org.apache.flink.runtime.minicluster.MiniClusterConfiguration.Builder().setConfiguration(cfg).setNumTaskManagers(1).setNumSlotsPerTaskManager(1).build());
                    cluster.start();warmRest=cluster.getRestAddress().get(30,java.util.concurrent.TimeUnit.SECONDS);warm=cluster;
                }
                return org.apache.flink.streaming.api.environment.StreamExecutionEnvironment.createRemoteEnvironment(warmRest.getHost(),warmRest.getPort());
            }catch(Exception e){System.err.println("Warm batch cluster unavailable, using a local cluster per run: "+e);}
        }
        return org.apache.flink.streaming.api.environment.StreamExecutionEnvironment.getExecutionEnvironment();
    }
    static Object jsonValue(Object v) {
        if (v == null || v instanceof String || v instanceof Number || v instanceof Boolean) return v;
        return v.toString();
    }
}
