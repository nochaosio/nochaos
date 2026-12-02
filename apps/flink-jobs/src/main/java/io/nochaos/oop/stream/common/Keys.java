package io.nochaos.oop.stream.common;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;

/**
 * Collision-free composite keys. Joining untrusted values with a separator
 * merges different identities ("a|b"+"c" and "a"+"b|c"); each part is
 * length-prefixed instead, so {@link #split} always returns the original parts.
 */
public final class Keys {
    private Keys() {}

    public static String of(String... parts) {
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            String v = p == null ? "" : p;
            sb.append(v.length()).append(':').append(v);
        }
        return sb.toString();
    }

    public static List<String> split(String key) {
        List<String> out = new ArrayList<>();
        int i = 0;
        while (i < key.length()) {
            int colon = key.indexOf(':', i);
            if (colon < 0) throw new IllegalArgumentException("malformed key");
            int len = Integer.parseInt(key.substring(i, colon));
            int start = colon + 1;
            if (len < 0 || start + len > key.length()) throw new IllegalArgumentException("malformed key");
            out.add(key.substring(start, start + len));
            i = start + len;
        }
        return out;
    }

    /** Stable 16-hex-char id of a composite key (SHA-256 prefix), for database primary keys and URLs. */
    public static String id(String... parts) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(of(parts).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(d, 0, 8);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
