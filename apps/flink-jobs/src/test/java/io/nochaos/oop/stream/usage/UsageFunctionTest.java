package io.nochaos.oop.stream.usage;

import static org.junit.jupiter.api.Assertions.*;

import io.nochaos.oop.stream.common.RawRecord;
import java.time.Instant;
import java.util.List;
import org.apache.flink.api.common.typeinfo.Types;
import org.apache.flink.streaming.api.operators.KeyedProcessOperator;
import org.apache.flink.streaming.util.KeyedOneInputStreamOperatorTestHarness;
import org.junit.jupiter.api.Test;

class UsageFunctionTest {
    static final long T0 = Instant.parse("2026-10-14T10:00:05Z").toEpochMilli();

    static RawRecord rec(int bytes) {
        return new RawRecord("t1", "traces", bytes, 1, 0, new byte[0]);
    }

    static KeyedOneInputStreamOperatorTestHarness<String, RawRecord, UsageUpdate> harness(UsageFunction.Seed seed) throws Exception {
        var h = new KeyedOneInputStreamOperatorTestHarness<>(new KeyedProcessOperator<>(new UsageFunction(seed)),
                r -> r.tenant + "|" + r.signal, Types.STRING);
        h.open();
        return h;
    }

    static UsageFunction.Seed seed(long monthBefore, long day, long minute) {
        return (tenant, signal, d, m) -> new long[] {monthBefore, day, 10, minute, 1};
    }

    @Test
    void keyWithoutStateStartsFromTheDurableHistory() throws Exception {
        // A redeploy without savepoint: the month so far (900) and today (300)
        // are in usage_day; counting must continue from them, not from zero.
        var h = harness(seed(900, 300, 0));
        h.setProcessingTime(T0);
        h.processElement(rec(50), 0);
        h.setProcessingTime(T0 + UsageFunction.INTERVAL_MS);
        List<UsageUpdate> out = h.extractOutputValues();
        UsageUpdate last = out.get(out.size() - 1);
        assertEquals(350, last.dayBytes);
        assertEquals(1250, last.monthBytes, "month = days before today + today + new bytes");
        assertEquals(50, last.minuteBytes);
    }

    @Test
    void minuteThatWasAlreadyStoredIsNotOverwrittenSmaller() throws Exception {
        var h = harness(seed(0, 500, 500)); // restarted within a minute that already holds 500
        h.setProcessingTime(T0);
        h.processElement(rec(20), 0);
        h.setProcessingTime(T0 + UsageFunction.INTERVAL_MS);
        UsageUpdate last = h.extractOutputValues().get(h.extractOutputValues().size() - 1);
        assertEquals(520, last.minuteBytes);
    }

    @Test
    void closingMinuteEmitsItsFinalTotal() throws Exception {
        var h = harness(seed(0, 0, 0));
        h.setProcessingTime(T0);
        h.processElement(rec(100), 0);
        h.setProcessingTime(T0 + UsageFunction.INTERVAL_MS); // flush: minute 10:00 = 100
        h.processElement(rec(7), 0);                         // late in 10:00, after its last flush
        long nextMinute = Instant.parse("2026-10-14T10:01:01Z").toEpochMilli();
        h.setProcessingTime(nextMinute);                     // timer of the next interval fires in 10:01
        h.processElement(rec(3), 0);
        List<UsageUpdate> out = h.extractOutputValues();
        long final1000 = out.stream().filter(u -> u.minute.equals("2026-10-14T10:00:00Z")).mapToLong(u -> u.minuteBytes).max().orElse(0);
        assertEquals(107, final1000, "the 7 bytes after the minute's last flush must reach usage_minute");
        long dayMax = out.stream().mapToLong(u -> u.dayBytes).max().orElse(0);
        assertTrue(dayMax >= 107);
    }

    @Test
    void seedFailureFallsBackToZeroAndKeepsCounting() throws Exception {
        var h = harness((t, s, d, m) -> { throw new IllegalStateException("db down"); });
        h.setProcessingTime(T0);
        h.processElement(rec(40), 0);
        h.setProcessingTime(T0 + UsageFunction.INTERVAL_MS);
        UsageUpdate last = h.extractOutputValues().get(h.extractOutputValues().size() - 1);
        assertEquals(40, last.monthBytes);
    }
}
