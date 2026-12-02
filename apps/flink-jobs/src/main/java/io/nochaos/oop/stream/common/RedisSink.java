package io.nochaos.oop.stream.common;

import java.io.IOException;
import org.apache.flink.api.connector.sink2.Sink;
import org.apache.flink.api.connector.sink2.SinkWriter;
import org.apache.flink.api.connector.sink2.WriterInitContext;
import redis.clients.jedis.DefaultJedisClientConfig;
import redis.clients.jedis.RedisClient;
import redis.clients.jedis.UnifiedJedis;

/** Writes each element to Redis. Subclasses must write absolute values so replays are idempotent. */
public abstract class RedisSink<T> implements Sink<T> {
    protected abstract void apply(UnifiedJedis redis, T value);

    /** Redis requires a password in the platform. */
    public static UnifiedJedis connect() {
        DefaultJedisClientConfig.Builder cfg = DefaultJedisClientConfig.builder().timeoutMillis(5000);
        String pw = Env.redisPassword();
        if (!pw.isEmpty()) {
            cfg.password(pw);
        }
        return RedisClient.builder().hostAndPort(Env.redisHost(), 6379).clientConfig(cfg.build()).build();
    }

    @Override
    public SinkWriter<T> createWriter(WriterInitContext context) throws IOException {
        UnifiedJedis redis = connect();
        return new SinkWriter<>() {
            @Override
            public void write(T element, Context ctx) {
                apply(redis, element);
            }

            @Override
            public void flush(boolean endOfInput) {}

            @Override
            public void close() {
                redis.close();
            }
        };
    }
}
