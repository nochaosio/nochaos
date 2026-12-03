package dataexport

import (
	"fmt"
	"regexp"
	"strings"
	"time"
)

// UnknownEnv is the partition of data without deployment.environment.name.
const UnknownEnv = "unknown"

var envSafeRe = regexp.MustCompile(`[^A-Za-z0-9._-]`)

// EnvPartition makes an environment name safe as a path segment. The
// environment comes from the API key (never from the client), but the
// partition must stay one segment whatever it holds.
func EnvPartition(env string) string {
	env = envSafeRe.ReplaceAllString(env, "_")
	if env == "" || env == "." || env == ".." {
		return UnknownEnv
	}
	if len(env) > 64 {
		env = env[:64]
	}
	return env
}

// ObjectKey is where one flushed batch goes. The time is the flush time in
// UTC: an object never spans partitions and late data never rewrites an
// old one. writer and seq make the name unique across replicas and
// restarts, so two writers never overwrite each other.
func ObjectKey(prefix string, s Signal, env string, at time.Time, writer string, seq uint64) string {
	t := at.UTC()
	var b strings.Builder
	if prefix != "" {
		b.WriteString(prefix)
		b.WriteByte('/')
	}
	fmt.Fprintf(&b, "%s/env=%s/year=%04d/month=%02d/day=%02d/hour=%02d/%s-%s-%06d.jsonl.gz",
		s, EnvPartition(env), t.Year(), int(t.Month()), t.Day(), t.Hour(), t.Format("20060102T150405Z"), writer, seq)
	return b.String()
}

// TestKey is the object the connection test writes and then deletes.
func TestKey(prefix string) string {
	if prefix == "" {
		return "_nochaos/connection-test"
	}
	return prefix + "/_nochaos/connection-test"
}

var writerSafeRe = regexp.MustCompile(`[^a-z0-9-]`)

// WriterID turns a host or pod name into the writer part of object names.
func WriterID(host, nonce string) string {
	host = writerSafeRe.ReplaceAllString(strings.ToLower(host), "-")
	if len(host) > 40 {
		host = host[len(host)-40:]
	}
	host = strings.Trim(host, "-")
	if host == "" {
		host = "w"
	}
	return host + "-" + nonce
}
