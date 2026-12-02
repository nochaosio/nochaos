package io.nochaos.oop.stream.schema;

import io.opentelemetry.proto.common.v1.AnyValue;

/**
 * A small HyperLogLog (2^7 registers, 128 bytes, about 9% standard error) that
 * estimates how many distinct values an attribute takes without keeping any of
 * them: only the maximum leading-zero rank per register survives, which cannot
 * be turned back into a value. Small enough to keep one per attribute key of
 * every schema subject.
 */
public final class Sketch {
    private Sketch() {}

    static final int P = 7;
    static final int M = 1 << P;

    public static byte[] create() { return new byte[M]; }

    public static void add(byte[] registers, long hash) {
        int idx = (int) (hash >>> (64 - P));
        long w = hash << P | (1L << (P - 1));
        byte rank = (byte) (Long.numberOfLeadingZeros(w) + 1);
        if (rank > registers[idx]) registers[idx] = rank;
    }

    /** dst = dst ∪ src. */
    public static void merge(byte[] dst, byte[] src) {
        for (int i = 0; i < M && i < src.length && i < dst.length; i++) {
            if (src[i] > dst[i]) dst[i] = src[i];
        }
    }

    public static long estimate(byte[] registers) {
        if (registers == null) return 0;
        double sum = 0;
        int zeros = 0;
        for (byte r : registers) {
            sum += 1.0 / (1L << r);
            if (r == 0) zeros++;
        }
        double alpha = 0.7213 / (1 + 1.079 / M);
        double e = alpha * M * M / sum;
        if (e <= 2.5 * M && zeros > 0) e = M * Math.log((double) M / zeros); // linear counting for small sets
        return Math.round(e);
    }

    /**
     * Stable 64-bit hash of an attribute value (same on every JVM, so sketches
     * restored from a checkpoint keep counting the same values as the same).
     * Protobuf's own hashCode() is not usable: it mixes in the descriptor's
     * identity hash.
     */
    public static long hash(AnyValue v) {
        long h = switch (v.getValueCase()) {
            case STRING_VALUE -> 1L << 56 ^ v.getStringValue().hashCode();
            case INT_VALUE -> 2L << 56 ^ v.getIntValue();
            case DOUBLE_VALUE -> 3L << 56 ^ Double.doubleToLongBits(v.getDoubleValue());
            case BOOL_VALUE -> v.getBoolValue() ? 4L << 56 | 1 : 4L << 56;
            case BYTES_VALUE -> 5L << 56 ^ v.getBytesValue().hashCode();
            case ARRAY_VALUE, KVLIST_VALUE -> 6L << 56 ^ v.toByteString().hashCode();
            default -> 0;
        };
        return mix(h + 0x9E3779B97F4A7C15L);
    }

    /** splitmix64 finalizer. */
    static long mix(long z) {
        z = (z ^ (z >>> 30)) * 0xBF58476D1CE4E5B9L;
        z = (z ^ (z >>> 27)) * 0x94D049BB133111EBL;
        return z ^ (z >>> 31);
    }
}
