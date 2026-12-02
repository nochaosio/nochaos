package io.nochaos.oop.stream.common;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import org.junit.jupiter.api.Test;

class KeysTest {
    @Test
    void delimitersInValuesDoNotMergeIdentities() {
        // The cost-meter collision of the otel-flink review: "a|b"+"c" vs "a"+"b|c".
        assertNotEquals(Keys.of("a|b", "c"), Keys.of("a", "b|c"));
        assertNotEquals(Keys.of("a:1", "b"), Keys.of("a", "1:b"));
        assertNotEquals(Keys.id("a|b", "c"), Keys.id("a", "b|c"));
    }

    @Test
    void splitRoundTrips() {
        List<String> parts = List.of("t1", "", "svc|x:2", "ünïcode");
        assertEquals(parts, Keys.split(Keys.of(parts.toArray(String[]::new))));
        assertEquals(List.of(""), Keys.split(Keys.of((String) null)));
    }

    @Test
    void malformedKeysAreRejected() {
        assertThrows(IllegalArgumentException.class, () -> Keys.split("5:abc"));
        assertThrows(IllegalArgumentException.class, () -> Keys.split("abc"));
    }

    @Test
    void idIsStableAndShort() {
        assertEquals(Keys.id("a", "b"), Keys.id("a", "b"));
        assertEquals(16, Keys.id("a", "b").length());
        assertTrue(Keys.id("x").matches("[0-9a-f]{16}"));
    }
}
