-- Late batches: with "seq < next_seq" as the whole duplicate test, a batch that
-- arrives after a later one is acknowledged as a duplicate and dropped.
-- missing_seqs holds the sequence numbers a jump skipped; a batch is a
-- duplicate only if it is below next_seq AND not missing, and has_gaps is true
-- exactly while something is missing. Bounded by the collector (a jump records
-- at most 1000 numbers).
ALTER TABLE rum_sessions ADD COLUMN IF NOT EXISTS missing_seqs int[] NOT NULL DEFAULT '{}';
