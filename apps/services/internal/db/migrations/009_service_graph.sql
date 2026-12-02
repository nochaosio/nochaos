-- Service graph computed by Flink (trace-analytics, graph module): calls
-- between services paired from CLIENT/SERVER and PRODUCER/CONSUMER spans,
-- per minute of the call start. Absolute values written with upserts, so a
-- replay after a checkpoint restore converges. Histogram layout: the
-- LatencyHistogram bounds (apps/services/internal/api/histogram.go).
CREATE TABLE service_graph_edges_minute (
    tenant_id       text NOT NULL,
    environment     text NOT NULL,
    client          text NOT NULL,
    server          text NOT NULL,
    connection_type text NOT NULL, -- rpc | database | messaging_system | virtual_node | user
    minute          timestamptz NOT NULL,
    calls           bigint NOT NULL,
    errors          bigint NOT NULL,
    client_sum_ms   double precision NOT NULL DEFAULT 0,
    server_sum_ms   double precision NOT NULL DEFAULT 0,
    client_hist     bigint[] NOT NULL DEFAULT '{}',
    server_hist     bigint[] NOT NULL DEFAULT '{}',
    PRIMARY KEY (tenant_id, environment, client, server, connection_type, minute)
);
CREATE INDEX service_graph_edges_minute_recent ON service_graph_edges_minute (tenant_id, minute);
-- Retention deletes by minute across tenants.
CREATE INDEX service_graph_edges_minute_age ON service_graph_edges_minute (minute);
