package io.nochaos.oop.stream.common;

/** Reads job configuration from environment variables with defaults. */
public final class Env {
    private Env() {}

    public static String get(String key, String def) {
        String v = System.getenv(key);
        return v == null || v.isBlank() ? def : v;
    }

    public static int getInt(String key, int def) {
        try {
            return Integer.parseInt(get(key, String.valueOf(def)));
        } catch (NumberFormatException e) {
            return def;
        }
    }

    public static String kafka() { return get("KAFKA_BROKERS", "kafka.oop-kafka.svc:9092"); }

    public static String redisHost() { return get("REDIS_HOST", "redis.oop-platform.svc"); }

    /** Empty when Redis runs without authentication (unit tests). */
    public static String redisPassword() { return get("REDIS_PASSWORD", ""); }

    public static String jdbcUrl() {
        return get("JDBC_URL", "jdbc:postgresql://postgres.oop-platform.svc:5432/oop");
    }

    public static String jdbcUser() { return get("JDBC_USER", "oop"); }

    public static String jdbcPassword() { return get("JDBC_PASSWORD", ""); }
}
