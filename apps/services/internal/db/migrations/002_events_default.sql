-- Every tenant gets its own ClickHouse for events by default (docs/decisions.md D20).
ALTER TABLE tenants ALTER COLUMN events_enabled SET DEFAULT true;
