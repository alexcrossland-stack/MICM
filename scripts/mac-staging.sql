-- Only run via mac-staging.mjs init, in a single transaction on a new cluster.
DO $$
BEGIN
  IF current_database() <> 'micm_pilot_local' OR current_user <> 'micm_local'
     OR inet_server_addr() IS NOT NULL OR current_setting('listen_addresses') <> ''
     OR EXISTS (SELECT 1 FROM companies) OR EXISTS (SELECT 1 FROM users)
     OR EXISTS (SELECT 1 FROM domains) OR EXISTS (SELECT 1 FROM invitations) THEN
    RAISE EXCEPTION 'Refusing non-empty or non-local pilot target';
  END IF;
END $$;

INSERT INTO companies(name) VALUES (:'ns' || '-a'), (:'ns' || '-b');
INSERT INTO domains(name) VALUES (:'ns' || '-strategy') RETURNING id AS domain_id \gset
INSERT INTO categories(domain_id, name) VALUES (:domain_id, :'ns' || '-planning') RETURNING id AS category_id \gset
INSERT INTO criteria(category_id, name, order_index)
  VALUES (:category_id, :'ns' || '-original', 0), (:category_id, :'ns' || '-two', 1);
INSERT INTO maturity_targets(company_id, domain_id, target_score)
  SELECT id, :domain_id, 3 FROM companies WHERE name = :'ns' || '-a';
