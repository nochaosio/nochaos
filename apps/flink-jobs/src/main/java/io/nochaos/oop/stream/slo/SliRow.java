package io.nochaos.oop.stream.slo;

import java.util.ArrayList;
import java.util.List;

/** Absolute counts of one (tenant, environment, service, operation, minute). A Flink POJO. */
public class SliRow {
    public String tenant = "";
    public String environment = "";
    public String service = "";
    public String operation = "";
    public long minute;
    public long total;
    public long errors;
    /** Latency histogram counts, {@link io.nochaos.oop.stream.common.LatencyHistogram} layout. */
    public long[] hist = new long[0];

    public SliRow() {}

    /** Rows of one flush of one service, written in one batch. */
    public static class Batch {
        public List<SliRow> rows = new ArrayList<>();

        public Batch() {}
    }
}
