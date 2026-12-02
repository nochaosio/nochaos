CREATE DATABASE IF NOT EXISTS oop;
CREATE TABLE IF NOT EXISTS oop.events
(
    timestamp  DateTime64(3) DEFAULT now64(3),
    event_type  LowCardinality(String),
    environment LowCardinality(String) DEFAULT 'production',
    body        JSON,
    -- Free-text search (issue #3): what /api/events/search?q= matches, kept as
    -- text so a search neither re-serializes the JSON column per row nor reads
    -- granules the n-gram filter rules out. NUL keeps a match from spanning
    -- both fields.
    search_text String MATERIALIZED lower(concat(event_type, char(0), toJSONString(body))) CODEC(ZSTD(1)),
    INDEX search_text_ngram search_text TYPE ngrambf_v1(3, 8192, 2, 0) GRANULARITY 1
)
ENGINE = MergeTree
PARTITION BY toDate(timestamp)
ORDER BY (event_type, timestamp)
TTL toDateTime(timestamp) + INTERVAL 7 DAY DELETE;
ALTER TABLE oop.events ADD COLUMN IF NOT EXISTS environment LowCardinality(String) DEFAULT 'production' AFTER event_type;
ALTER TABLE oop.events MODIFY TTL toDateTime(timestamp) + INTERVAL 7 DAY DELETE;
ALTER TABLE oop.events ADD COLUMN IF NOT EXISTS search_text String MATERIALIZED lower(concat(event_type, char(0), toJSONString(body))) CODEC(ZSTD(1));
ALTER TABLE oop.events ADD INDEX IF NOT EXISTS search_text_ngram search_text TYPE ngrambf_v1(3, 8192, 2, 0) GRANULARITY 1;
