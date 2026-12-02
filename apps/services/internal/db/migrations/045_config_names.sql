-- Configuration as code (docs/config-as-code.md): metadata.name, the stable
-- identity of a resource in a YAML or JSON document, independent of its
-- title, so a title can change without a delete and a create.
--
-- NULL until a document names the resource: the API then derives a name from
-- the title (slug, unique per kind) and stores it on the next apply. Alert
-- rules and heartbeats share one table, so their names are unique across both.
-- Probe modules need no column: their name already is a slug.
ALTER TABLE dashboards ADD COLUMN config_name text;
ALTER TABLE alert_rules ADD COLUMN config_name text;
ALTER TABLE slos ADD COLUMN config_name text;
ALTER TABLE probes ADD COLUMN config_name text;
ALTER TABLE notification_channels ADD COLUMN config_name text;
ALTER TABLE notebooks ADD COLUMN config_name text;

CREATE UNIQUE INDEX dashboards_config_name ON dashboards (tenant_id, config_name) WHERE config_name IS NOT NULL;
CREATE UNIQUE INDEX alert_rules_config_name ON alert_rules (tenant_id, config_name) WHERE config_name IS NOT NULL;
CREATE UNIQUE INDEX slos_config_name ON slos (tenant_id, config_name) WHERE config_name IS NOT NULL;
CREATE UNIQUE INDEX probes_config_name ON probes (tenant_id, config_name) WHERE config_name IS NOT NULL;
CREATE UNIQUE INDEX notification_channels_config_name ON notification_channels (tenant_id, config_name) WHERE config_name IS NOT NULL;
CREATE UNIQUE INDEX notebooks_config_name ON notebooks (tenant_id, config_name) WHERE config_name IS NOT NULL;
