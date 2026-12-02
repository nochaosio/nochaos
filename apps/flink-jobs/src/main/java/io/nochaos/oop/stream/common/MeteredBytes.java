package io.nochaos.oop.stream.common;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.opentelemetry.proto.collector.logs.v1.ExportLogsServiceRequest;
import io.opentelemetry.proto.collector.metrics.v1.ExportMetricsServiceRequest;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.resource.v1.Resource;

/** Canonical uncompressed payload, excluding routing metadata added by us.
 * OTLP uses protobuf; events use UTF-8 JSON of the customer's body. HTTP headers,
 * gzip, Kafka replication and the Vector envelope never consume allowances.
 */
public final class MeteredBytes {
 private static final ObjectMapper JSON=new ObjectMapper();
 private MeteredBytes(){}
 private static void strip(Resource.Builder resource){
  var attributes=resource.getAttributesList().stream()
    .filter(a -> !a.getKey().equals("tenant.id") && !a.getKey().equals("deployment.environment.name"))
    .toList();
  resource.clearAttributes().addAllAttributes(attributes);
 }
 /** Metered size of an already parsed request (the same as count() on its bytes). */
 public static int of(ExportTraceServiceRequest parsed){
  var req=parsed.toBuilder();
  for(var r:req.getResourceSpansBuilderList())strip(r.getResourceBuilder());
  return req.build().getSerializedSize();
 }
 public static int of(ExportLogsServiceRequest parsed){
  var req=parsed.toBuilder();
  for(var r:req.getResourceLogsBuilderList())strip(r.getResourceBuilder());
  return req.build().getSerializedSize();
 }
 public static int of(ExportMetricsServiceRequest parsed){
  var req=parsed.toBuilder();
  for(var r:req.getResourceMetricsBuilderList())strip(r.getResourceBuilder());
  return req.build().getSerializedSize();
 }
 public static int count(String signal,byte[] payload){
  try {
   return switch(signal){
    case "traces" -> of(ExportTraceServiceRequest.parseFrom(payload));
    case "logs" -> of(ExportLogsServiceRequest.parseFrom(payload));
    case "metrics" -> of(ExportMetricsServiceRequest.parseFrom(payload));
    case "events" -> {
     var node=JSON.readTree(payload);yield JSON.writeValueAsBytes(node.has("body")?node.get("body"):node).length;
    }
    default -> 0;
   };
  }catch(Exception e){throw new IllegalArgumentException("Cannot meter invalid "+signal+" payload",e);}
 }
}
