package io.nochaos.oop.stream.common;

import java.util.List;
import java.util.regex.Pattern;

/** Topic and tenant conventions shared with the Go services. */
public final class Signals {
    private Signals() {}

    public static final List<String> TELEMETRY_TOPICS = List.of("otlp.traces", "otlp.metrics", "otlp.logs", "events.raw");
    public static final List<String> ALL = List.of("metrics", "traces", "logs", "events");
    public static final String USAGE_TOPIC = "platform.usage";
    public static final String STORAGE_TOPIC = "platform.storage-usage";

    private static final Pattern TENANT = Pattern.compile("^[a-z][a-z0-9]{7}$");

    public static String fromTopic(String topic) {
        return switch (topic) {
            case "otlp.traces" -> "traces";
            case "otlp.metrics" -> "metrics";
            case "otlp.logs" -> "logs";
            case "events.raw" -> "events";
            default -> null;
        };
    }

    public static boolean validTenant(String t) { return t != null && TENANT.matcher(t).matches(); }
}
