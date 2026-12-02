package io.nochaos.oop.stream.common;

import java.time.Duration;
import org.apache.flink.configuration.Configuration;
import org.apache.flink.core.execution.CheckpointingMode;
import org.apache.flink.streaming.api.environment.StreamExecutionEnvironment;

/** Common job setup: checkpoints every 30 s (docs/architecture.md#stream-processing). */
public final class Jobs {
    private Jobs() {}

    public static StreamExecutionEnvironment env() {
        var env = StreamExecutionEnvironment.getExecutionEnvironment(new Configuration());
        env.enableCheckpointing(Duration.ofSeconds(30).toMillis(), CheckpointingMode.EXACTLY_ONCE);
        env.getCheckpointConfig().setMinPauseBetweenCheckpoints(Duration.ofSeconds(10).toMillis());
        env.getCheckpointConfig().setCheckpointTimeout(Duration.ofMinutes(2).toMillis());
        return env;
    }
}
