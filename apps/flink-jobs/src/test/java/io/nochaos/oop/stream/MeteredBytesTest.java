package io.nochaos.oop.stream;
import io.nochaos.oop.stream.common.MeteredBytes;
import io.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.resource.v1.Resource;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.common.v1.AnyValue;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
class MeteredBytesTest{
 static KeyValue attr(String k,String v){return KeyValue.newBuilder().setKey(k).setValue(AnyValue.newBuilder().setStringValue(v)).build();}
 @Test void internalStampingIsNotBilled(){
  var original=Resource.newBuilder().addAttributes(attr("service.name","checkout"));
  var input=ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder().setResource(original)).build();
  var stamped=ExportTraceServiceRequest.newBuilder().addResourceSpans(ResourceSpans.newBuilder().setResource(original.addAttributes(attr("tenant.id","abcdefgh")).addAttributes(attr("deployment.environment.name","production")))).build();
  assertEquals(input.getSerializedSize(),MeteredBytes.count("traces",stamped.toByteArray()));
 }
 @Test void eventEnvelopeAndWhitespaceDoNotConsumeFranchise(){
  byte[] event="{\"tenant_id\":\"abcdefgh\",\"environment\":\"production\",\"body\":{\"x\": 1}}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
  assertEquals(7,MeteredBytes.count("events",event));
 }
 @Test void invalidTelemetryCannotSilentlyCreateFreeUsage(){
  assertThrows(IllegalArgumentException.class,()->MeteredBytes.count("traces",new byte[]{(byte)255}));
 }
}
