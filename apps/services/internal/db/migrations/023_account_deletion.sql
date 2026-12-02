-- Fence delayed Kafka writes to shared analytical tables after an account
-- is suspended or removed.
CREATE FUNCTION reject_removed_tenant_data() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM tenants WHERE id=NEW.tenant_id AND status IN ('suspended','deleted')) THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END $$;
DO $$
DECLARE tbl text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['usage_minute','usage_day','insights_day','insights_services',
      'error_groups','error_minutes','service_graph_edges_minute','slo_sli_minute','deployments',
      'deployment_operations','failure_patterns','log_patterns','log_pattern_minutes','log_pattern_events',
      'schema_attributes','schema_changes','rum_sessions','rum_page_views']
    LOOP
        EXECUTE format('CREATE TRIGGER reject_removed_tenant BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION reject_removed_tenant_data()', tbl);
    END LOOP;
END $$;
