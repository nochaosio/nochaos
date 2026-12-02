package ttlcache

import "math/bits"

// spread picks a shard for key; callers take its top bits. It only balances
// shards (the maps hash keys themselves), so it trades a full hash for
// speed: the length and four 8-byte words at 0, (n-8)/3, 2(n-8)/3 and n-8,
// rotated apart and folded by one multiplication. Up to 32 bytes those
// words overlap and cover every byte; longer keys that differ only between
// them share a shard, which costs balance, never correctness.
// maphash.String takes ~6 ns on a 74-byte token key, this ~1 ns, on a hit
// path of ~15 ns.
func spread(seed uint64, key string) uint64 {
	n := len(key)
	h := seed ^ uint64(n)
	if n < 8 {
		var w uint64
		for i := range n {
			w |= uint64(key[i]) << (8 * i)
		}
		return (h ^ w) * prime
	}
	step := (n - 8) / 3
	h ^= word(key, 0) ^ bits.RotateLeft64(word(key, step), 16) ^
		bits.RotateLeft64(word(key, 2*step), 32) ^ bits.RotateLeft64(word(key, n-8), 48)
	h ^= h >> 29
	return h * prime
}

const prime = 0x9E3779B97F4A7C15

// word loads key[i:i+8] little-endian.
func word(key string, i int) uint64 {
	_ = key[i+7]
	return uint64(key[i]) | uint64(key[i+1])<<8 | uint64(key[i+2])<<16 | uint64(key[i+3])<<24 |
		uint64(key[i+4])<<32 | uint64(key[i+5])<<40 | uint64(key[i+6])<<48 | uint64(key[i+7])<<56
}
