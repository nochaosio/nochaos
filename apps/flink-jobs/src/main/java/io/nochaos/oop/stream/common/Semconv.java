package io.nochaos.oop.stream.common;

import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import java.util.List;
import java.util.Map;

/**
 * OpenTelemetry semantic convention names and their deprecated predecessors.
 * Lookups try the stable name first and fall back to the old one, so data
 * from older SDKs lands in the same place (for example db.system then
 * db.system.name). Span attributes win over resource attributes.
 */
public final class Semconv {
    private Semconv() {}

    public static final String UNKNOWN_SERVICE = "unknown_service";

    public static final String SERVICE_NAME = "service.name";
    public static final String SERVICE_NAMESPACE = "service.namespace";
    public static final String SERVICE_VERSION = "service.version";
    public static final String DEPLOYMENT_ENVIRONMENT = "deployment.environment.name";
    public static final String HTTP_METHOD = "http.request.method";
    public static final String HTTP_ROUTE = "http.route";
    public static final String HTTP_STATUS = "http.response.status_code";
    public static final String RPC_SYSTEM = "rpc.system";
    public static final String RPC_SERVICE = "rpc.service";
    public static final String RPC_METHOD = "rpc.method";
    public static final String DB_SYSTEM = "db.system.name";
    public static final String DB_NAMESPACE = "db.namespace";
    public static final String DB_OPERATION = "db.operation.name";
    public static final String MESSAGING_SYSTEM = "messaging.system";
    public static final String MESSAGING_DESTINATION = "messaging.destination.name";
    public static final String SERVER_ADDRESS = "server.address";
    public static final String URL_FULL = "url.full";
    public static final String PEER_SERVICE = "peer.service";
    public static final String EXCEPTION_TYPE = "exception.type";
    public static final String HTTP_RESEND_COUNT = "http.request.resend_count";
    /** Not semantic conventions (none exist yet): what resilience libraries report. */
    public static final List<String> BREAKER_STATE = List.of("resilience4j.circuitbreaker.state", "circuit_breaker.state");

    /**
     * Deprecated name -> stable name. Also used by schema drift to tell a
     * semantic convention rename from an unrelated attribute change.
     */
    public static final Map<String, String> RENAMES = Map.ofEntries(
            Map.entry("deployment.environment", DEPLOYMENT_ENVIRONMENT),
            Map.entry("http.method", HTTP_METHOD),
            Map.entry("http.status_code", HTTP_STATUS),
            Map.entry("http.url", URL_FULL),
            Map.entry("http.target", "url.path"),
            Map.entry("http.scheme", "url.scheme"),
            Map.entry("http.user_agent", "user_agent.original"),
            Map.entry("http.client_ip", "client.address"),
            Map.entry("http.request_content_length", "http.request.body.size"),
            Map.entry("http.response_content_length", "http.response.body.size"),
            Map.entry("net.peer.name", SERVER_ADDRESS),
            Map.entry("net.peer.port", "server.port"),
            Map.entry("net.host.name", "server.address"),
            Map.entry("net.host.port", "server.port"),
            Map.entry("net.sock.peer.addr", "network.peer.address"),
            Map.entry("net.sock.peer.port", "network.peer.port"),
            Map.entry("net.transport", "network.transport"),
            Map.entry("db.system", DB_SYSTEM),
            Map.entry("db.name", DB_NAMESPACE),
            Map.entry("db.operation", DB_OPERATION),
            Map.entry("db.statement", "db.query.text"),
            Map.entry("db.sql.table", "db.collection.name"),
            Map.entry("messaging.destination", MESSAGING_DESTINATION),
            Map.entry("messaging.operation", "messaging.operation.type"),
            Map.entry("code.function", "code.function.name"),
            Map.entry("code.filepath", "code.file.path"),
            Map.entry("code.lineno", "code.line.number"),
            Map.entry("exception.escaped", "exception.escaped"),
            Map.entry("enduser.id", "user.id"));

    /** The attribute value as a string, "" when absent or not a scalar. */
    public static String get(List<KeyValue> attrs, String key) {
        if (attrs == null) return "";
        for (KeyValue kv : attrs) {
            if (key.equals(kv.getKey())) return stringify(kv.getValue());
        }
        return "";
    }

    /** Stable name, then each deprecated name that maps to it. */
    public static String resolve(List<KeyValue> attrs, String stable) {
        String v = get(attrs, stable);
        if (!v.isEmpty()) return v;
        for (Map.Entry<String, String> e : RENAMES.entrySet()) {
            if (e.getValue().equals(stable) && !e.getKey().equals(stable)) {
                v = get(attrs, e.getKey());
                if (!v.isEmpty()) return v;
            }
        }
        return "";
    }

    /**
     * Host of an absolute URL ("" when there is none). Bounded and lenient:
     * the value is untrusted, so anything unparsable names no peer.
     */
    public static String hostOf(String url) {
        if (url == null || url.isEmpty() || url.length() > 2048) return "";
        try {
            String host = new java.net.URI(url.trim()).getHost();
            return host == null ? "" : host.toLowerCase(java.util.Locale.ROOT);
        } catch (java.net.URISyntaxException e) {
            return "";
        }
    }

    /** Span first, then resource. */
    public static String resolve(List<KeyValue> span, List<KeyValue> resource, String stable) {
        String v = resolve(span, stable);
        return v.isEmpty() ? resolve(resource, stable) : v;
    }

    /** OTLP AnyValue type names, as schema drift reports them. */
    public static String typeOf(AnyValue v) {
        return switch (v.getValueCase()) {
            case STRING_VALUE -> "string";
            case BOOL_VALUE -> "bool";
            case INT_VALUE -> "int";
            case DOUBLE_VALUE -> "double";
            case ARRAY_VALUE -> "array";
            case KVLIST_VALUE -> "map";
            case BYTES_VALUE -> "bytes";
            default -> "empty";
        };
    }

    public static String stringify(AnyValue v) {
        return switch (v.getValueCase()) {
            case STRING_VALUE -> v.getStringValue();
            case INT_VALUE -> Long.toString(v.getIntValue());
            case DOUBLE_VALUE -> Double.toString(v.getDoubleValue());
            case BOOL_VALUE -> Boolean.toString(v.getBoolValue());
            default -> "";
        };
    }

    /** Truncates untrusted text before it reaches state or a database row. */
    public static String bound(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max);
    }
}
