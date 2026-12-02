package io.nochaos.oop.stream.insights;

/**
 * HyperLogLog with 2^12 registers (about 1.6% standard error, 4 KiB), used to
 * estimate distinct traces per tenant and day without storing trace ids.
 */
public class Hll {
    static final int P = 12;
    static final int M = 1 << P;
    public byte[] registers = new byte[M];

    public void add(long hash) {
        int idx = (int) (hash >>> (64 - P));
        long w = hash << P | (1L << (P - 1));
        byte rank = (byte) (Long.numberOfLeadingZeros(w) + 1);
        if (rank > registers[idx]) registers[idx] = rank;
    }

    public long estimate() {
        double sum = 0;
        int zeros = 0;
        for (byte r : registers) {
            sum += 1.0 / (1L << r);
            if (r == 0) zeros++;
        }
        double alpha = 0.7213 / (1 + 1.079 / M);
        double e = alpha * M * M / sum;
        if (e <= 2.5 * M && zeros > 0) e = M * Math.log((double) M / zeros);
        return Math.round(e);
    }

    /** 64-bit mix (splitmix64 finalizer) over arbitrary bytes. */
    public static long hash(byte[] b) {
        long h = 0x9E3779B97F4A7C15L;
        for (byte x : b) {
            h ^= (x & 0xff);
            h *= 0xBF58476D1CE4E5B9L;
            h ^= h >>> 31;
        }
        h ^= h >>> 30;
        h *= 0xBF58476D1CE4E5B9L;
        h ^= h >>> 27;
        h *= 0x94D049BB133111EBL;
        return h ^ (h >>> 31);
    }
}
