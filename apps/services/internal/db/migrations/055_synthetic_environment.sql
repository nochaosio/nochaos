-- Community organizations get a second environment, synthetic, for demo and
-- test data (fake data picks it by default), as a first run now creates
-- (store.SetupOrganization). Once: a synthetic environment deleted later
-- stays deleted. Only the community plan: an edition with its own catalog
-- decides its environments.
INSERT INTO environments (tenant_id, name)
SELECT id, 'synthetic' FROM tenants WHERE plan_id = 'community' AND status <> 'deleted'
ON CONFLICT DO NOTHING;
