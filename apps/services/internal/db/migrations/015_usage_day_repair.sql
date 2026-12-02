-- Repairs daily usage overwritten by the usage-aggregator after a restart
-- without state (a whole day was recorded as the bytes since the restart:
-- 41 KB for a day of 23.9 MB). The per-minute rows
-- survived; a day is never less than its minutes. Idempotent, never lowers a
-- value; the job now seeds its totals from these rows and never lowers them.
INSERT INTO usage_day (tenant_id, signal, day, bytes, items)
SELECT tenant_id, signal, (ts AT TIME ZONE 'UTC')::date, sum(bytes), sum(items)
FROM usage_minute
GROUP BY 1, 2, 3
ON CONFLICT (tenant_id, signal, day) DO UPDATE
SET bytes = GREATEST(usage_day.bytes, EXCLUDED.bytes),
    items = GREATEST(usage_day.items, EXCLUDED.items);
