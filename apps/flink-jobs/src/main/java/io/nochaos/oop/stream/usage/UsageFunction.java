package io.nochaos.oop.stream.usage;

import io.nochaos.oop.stream.common.Db;
import io.nochaos.oop.stream.common.RawRecord;
import java.io.Serializable;
import java.sql.Connection;
import java.sql.Date;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import org.apache.flink.api.common.functions.OpenContext;
import org.apache.flink.api.common.state.ValueState;
import org.apache.flink.api.common.state.ValueStateDescriptor;
import org.apache.flink.metrics.Counter;
import org.apache.flink.streaming.api.functions.KeyedProcessFunction;
import org.apache.flink.util.Collector;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Keyed by tenant|signal. Accumulates bytes and items into the current flush
 * window, minute, day and month buckets (UTC) and emits a {@link UsageUpdate}
 * every interval while the key is active. Totals live in checkpointed state,
 * so the emitted values are absolute and safe to upsert.
 *
 * <p>State can still be lost (a redeploy without savepoint, a dev restart).
 * A key that starts without state therefore seeds its day and month totals
 * from the durable history (usage_day, usage_minute) before counting: without
 * that, the month counter the portal and API read would restart from
 * zero and the day rows would be overwritten with the bytes since the restart.
 *
 * <p>When a minute closes, its final total is emitted before the counters
 * roll, so bytes that arrive after the minute's last flush still reach
 * usage_minute.
 */
public class UsageFunction extends KeyedProcessFunction<String, RawRecord, UsageUpdate> {
    public static final long INTERVAL_MS = 10_000;
    private static final Logger LOG = LoggerFactory.getLogger(UsageFunction.class);
    static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("yyyy-MM-dd").withZone(ZoneOffset.UTC);
    static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("yyyy-MM").withZone(ZoneOffset.UTC);

    /** Durable totals a key starts from when it has no state. */
    public interface Seed extends Serializable {
        /** {monthBytesBeforeDay, dayBytes, dayItems, minuteBytes, minuteItems}. */
        long[] load(String tenant, String signal, String day, String minute) throws Exception;
    }

    /** Reads the seed from PostgreSQL (the tables HistorySink writes). */
    public static final class DbSeed implements Seed {
        private transient Connection db;

        @Override
        public long[] load(String tenant, String signal, String day, String minute) throws SQLException {
            if (db == null || db.isClosed()) db = Db.connect();
            LocalDate d = LocalDate.parse(day);
            long[] out = new long[5];
            try (PreparedStatement q = db.prepareStatement("""
                    SELECT coalesce(sum(bytes) FILTER (WHERE day < ?), 0),
                           coalesce(max(bytes) FILTER (WHERE day = ?), 0),
                           coalesce(max(items) FILTER (WHERE day = ?), 0)
                    FROM usage_day WHERE tenant_id = ? AND signal = ? AND day >= ?""")) {
                q.setDate(1, Date.valueOf(d));
                q.setDate(2, Date.valueOf(d));
                q.setDate(3, Date.valueOf(d));
                q.setString(4, tenant);
                q.setString(5, signal);
                q.setDate(6, Date.valueOf(d.withDayOfMonth(1)));
                try (ResultSet r = q.executeQuery()) {
                    if (r.next()) {
                        out[0] = r.getLong(1);
                        out[1] = r.getLong(2);
                        out[2] = r.getLong(3);
                    }
                }
            }
            try (PreparedStatement q = db.prepareStatement(
                    "SELECT bytes, items FROM usage_minute WHERE tenant_id = ? AND signal = ? AND ts = ?")) {
                q.setString(1, tenant);
                q.setString(2, signal);
                q.setTimestamp(3, Timestamp.from(Instant.parse(minute)));
                try (ResultSet r = q.executeQuery()) {
                    if (r.next()) {
                        out[3] = r.getLong(1);
                        out[4] = r.getLong(2);
                    }
                }
            }
            return out;
        }
    }

    private final Seed seed;
    private transient ValueState<Totals> totals;
    private transient Counter seeded;
    private transient Counter seedFailures;

    public UsageFunction() {
        this(new DbSeed());
    }

    public UsageFunction(Seed seed) {
        this.seed = seed;
    }

    public static class Totals {
        public String tenant, signal, minute, day, month;
        public long windowBytes, windowItems, minuteBytes, minuteItems, dayBytes, dayItems, monthBytes;
        public long nextFlush;
        public boolean dirty;
        /** Bytes were added to the current minute after its last emitted update. */
        public boolean minutePending;
    }

    @Override
    public void open(OpenContext ctx) {
        totals = getRuntimeContext().getState(new ValueStateDescriptor<>("totals", Totals.class));
        var m = getRuntimeContext().getMetricGroup();
        seeded = m.counter("oopUsageSeeded");
        seedFailures = m.counter("oopUsageSeedFailures");
    }

    static String minuteOf(Instant now) {
        return now.truncatedTo(ChronoUnit.MINUTES).toString();
    }

    static void roll(Totals t, Instant now) {
        String minute = minuteOf(now);
        String day = DAY.format(now);
        String month = MONTH.format(now);
        if (!minute.equals(t.minute)) { t.minute = minute; t.minuteBytes = 0; t.minuteItems = 0; t.minutePending = false; }
        if (!day.equals(t.day)) { t.day = day; t.dayBytes = 0; t.dayItems = 0; }
        if (!month.equals(t.month)) { t.month = month; t.monthBytes = 0; }
    }

    /** A key without state starts from the durable history (see class comment). */
    Totals fresh(RawRecord r, Instant now) {
        Totals t = new Totals();
        t.tenant = r.tenant;
        t.signal = r.signal;
        t.minute = minuteOf(now);
        t.day = DAY.format(now);
        t.month = MONTH.format(now);
        try {
            long[] s = seed.load(r.tenant, r.signal, t.day, t.minute);
            t.dayBytes = s[1];
            t.dayItems = s[2];
            t.monthBytes = s[0] + s[1];
            t.minuteBytes = s[3];
            t.minuteItems = s[4];
            if (seeded != null) seeded.inc();
        } catch (Exception e) {
            // Counting goes on; the history sink never lowers stored rows.
            LOG.warn("usage seed for {}/{} failed, starting from zero: {}", r.tenant, r.signal, e.toString());
            if (seedFailures != null) seedFailures.inc();
        }
        return t;
    }

    static UsageUpdate snapshot(Totals t, long at) {
        UsageUpdate u = new UsageUpdate();
        u.tenant = t.tenant;
        u.signal = t.signal;
        u.bytesPerSec = t.windowBytes * 1000.0 / INTERVAL_MS;
        u.itemsPerSec = t.windowItems * 1000.0 / INTERVAL_MS;
        u.minute = t.minute;
        u.minuteBytes = t.minuteBytes;
        u.minuteItems = t.minuteItems;
        u.day = t.day;
        u.dayBytes = t.dayBytes;
        u.dayItems = t.dayItems;
        u.month = t.month;
        u.monthBytes = t.monthBytes;
        u.at = at;
        return u;
    }

    /** Emits the final total of a minute that is about to roll over. */
    static void closeMinute(Totals t, Instant now, long at, Collector<UsageUpdate> out) {
        if (t.minutePending && !minuteOf(now).equals(t.minute)) {
            out.collect(snapshot(t, at));
            t.minutePending = false;
        }
    }

    @Override
    public void processElement(RawRecord r, Context ctx, Collector<UsageUpdate> out) throws Exception {
        long now = ctx.timerService().currentProcessingTime();
        Instant at = Instant.ofEpochMilli(now);
        Totals t = totals.value();
        if (t == null) t = fresh(r, at);
        closeMinute(t, at, now, out);
        roll(t, at);
        t.windowBytes += r.bytes;
        t.windowItems += r.items;
        t.minuteBytes += r.bytes;
        t.minuteItems += r.items;
        t.dayBytes += r.bytes;
        t.dayItems += r.items;
        t.monthBytes += r.bytes;
        t.dirty = true;
        t.minutePending = true;
        if (t.nextFlush <= now) {
            t.nextFlush = (now / INTERVAL_MS + 1) * INTERVAL_MS;
            ctx.timerService().registerProcessingTimeTimer(t.nextFlush);
        }
        totals.update(t);
    }

    @Override
    public void onTimer(long ts, OnTimerContext ctx, Collector<UsageUpdate> out) throws Exception {
        Totals t = totals.value();
        if (t == null) return;
        Instant at = Instant.ofEpochMilli(ts);
        closeMinute(t, at, ts, out);
        roll(t, at);
        out.collect(snapshot(t, ts));
        t.minutePending = false;
        boolean idle = t.windowBytes == 0;
        t.windowBytes = 0;
        t.windowItems = 0;
        // Keep ticking one extra interval after traffic stops so rates drop to zero.
        if (!idle) {
            t.nextFlush = ts + INTERVAL_MS;
            ctx.timerService().registerProcessingTimeTimer(t.nextFlush);
        } else {
            t.nextFlush = 0;
        }
        totals.update(t);
    }
}
