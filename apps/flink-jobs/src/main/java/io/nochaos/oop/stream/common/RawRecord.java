package io.nochaos.oop.stream.common;

/**
 * One Kafka record of customer telemetry. tenant comes from the x-tenant-id
 * header (or the record key); bytes is the uncompressed payload size, the
 * metering unit of "ingested bytes" (docs/architecture.md#stream-processing).
 */
public class RawRecord {
    public String tenant;
    public String signal;
    public int bytes;
    public long items;
    public long timestamp;
    /** Raw payload, kept only when the job needs to look inside it. */
    public byte[] payload;

    public RawRecord() {}

    public RawRecord(String tenant, String signal, int bytes, long items, long timestamp, byte[] payload) {
        this.tenant = tenant;
        this.signal = signal;
        this.bytes = bytes;
        this.items = items;
        this.timestamp = timestamp;
        this.payload = payload;
    }

    public String key() { return tenant + "|" + signal; }
}
