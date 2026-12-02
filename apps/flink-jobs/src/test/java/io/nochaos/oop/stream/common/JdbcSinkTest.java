package io.nochaos.oop.stream.common;

import static org.junit.jupiter.api.Assertions.*;

import java.sql.SQLException;
import org.junit.jupiter.api.Test;

/** The 2026-11-05 incident: an error message with a NUL byte crash-looped telemetry-insights. */
class JdbcSinkTest {
    @Test
    void dataErrorsAreTheElementsFaultNotTheDatabases() {
        assertTrue(JdbcSink.isDataError(new SQLException("invalid byte sequence for encoding \"UTF8\": 0x00", "22021")));
        assertTrue(JdbcSink.isDataError(new SQLException("value out of range", "22003")));
        assertFalse(JdbcSink.isDataError(new SQLException("connection refused", "08001")));
        assertFalse(JdbcSink.isDataError(new SQLException("deadlock", "40P01")));
        assertFalse(JdbcSink.isDataError(new SQLException("no state")));
    }

    @Test
    void textDropsNulBytes() {
        assertEquals("boom: bad", JdbcSink.text("boom\u0000: bad\u0000"));
        assertEquals("plain", JdbcSink.text("plain"));
        assertNull(JdbcSink.text(null));
    }
}
