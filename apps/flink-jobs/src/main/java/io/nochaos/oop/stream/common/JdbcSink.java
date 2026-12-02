package io.nochaos.oop.stream.common;

import java.io.IOException;
import java.sql.Connection;
import java.sql.SQLException;
import org.apache.flink.api.connector.sink2.Sink;
import org.apache.flink.api.connector.sink2.SinkWriter;
import org.apache.flink.api.connector.sink2.WriterInitContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Writes each element to PostgreSQL with upserts of absolute values, so a
 * replay after a checkpoint restore converges to the same rows.
 */
public abstract class JdbcSink<T> implements Sink<T> {
    private static final Logger LOG = LoggerFactory.getLogger(JdbcSink.class);

    protected abstract void apply(Connection conn, T value) throws SQLException;

    /**
     * SQLSTATE class 22 (data exception: a NUL byte or invalid UTF-8 in
     * customer text, a number out of range) fails the same way on every
     * retry: failing the job would restart it on the same element forever.
     */
    static boolean isDataError(SQLException e) {
        String state = e.getSQLState();
        return state != null && state.startsWith("22");
    }

    /** PostgreSQL text cannot hold NUL: customer strings go through this. */
    public static String text(String s) {
        return s == null || s.indexOf('\u0000') < 0 ? s : s.replace("\u0000", "");
    }

    @Override
    public SinkWriter<T> createWriter(WriterInitContext context) throws IOException {
        return new SinkWriter<>() {
            private Connection conn;
            private long skipped;

            private Connection conn() throws SQLException {
                if (conn == null || conn.isClosed() || !conn.isValid(2)) {
                    conn = Db.connect();
                    conn.setAutoCommit(true);
                }
                return conn;
            }

            @Override
            public void write(T element, Context ctx) throws IOException {
                try {
                    apply(conn(), element);
                } catch (SQLException e) {
                    if (isDataError(e)) {
                        if (skipped++ % 1000 == 0) {
                            LOG.warn("{}: element skipped, PostgreSQL refused its data ({} so far): {}",
                                    JdbcSink.this.getClass().getSimpleName(), skipped, e.getMessage());
                        }
                        return;
                    }
                    conn = null;
                    throw new IOException("postgres write failed", e);
                }
            }

            @Override
            public void flush(boolean endOfInput) {}

            @Override
            public void close() throws Exception {
                if (conn != null) conn.close();
            }
        };
    }
}
