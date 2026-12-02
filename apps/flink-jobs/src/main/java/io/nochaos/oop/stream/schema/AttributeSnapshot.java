package io.nochaos.oop.stream.schema;

import java.util.ArrayList;

/**
 * The current learned schema of one subject, written as absolute rows: the
 * sink upserts every attribute and deletes the subject's rows that are no
 * longer part of it. A POJO.
 */
public class AttributeSnapshot {
    public String tenant = "";
    public String environment = "";
    public String service = "";
    public String signal = "";
    public String subject = "";
    public ArrayList<Row> rows = new ArrayList<>();

    public AttributeSnapshot() {}

    /** One attribute key of the schema. A POJO. */
    public static class Row {
        public String scope = "";
        public String attribute = "";
        public String valueType = "";
        public long cardinality;
        public long firstSeen;
        public long lastSeen;

        public Row() {}
    }
}
