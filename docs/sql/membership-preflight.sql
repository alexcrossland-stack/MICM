-- Aggregate evidence only. Reconcile identities privately with the approved roster.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '5s';
SELECT CURRENT_TIMESTAMP AS observed_at,
  count(*) FILTER (WHERE u.is_active AND u.role = 'super_admin' AND u.company_id IS NULL)
    AS active_global_admins,
  count(*) FILTER (WHERE u.is_active AND (
    u.role NOT IN ('super_admin', 'company_admin', 'company_user')
    OR (u.role = 'super_admin' AND u.company_id IS NOT NULL)
    OR (u.role <> 'super_admin' AND u.company_id IS NULL)
  )) AS invalid_role_mappings,
  count(*) FILTER (WHERE u.is_active AND NOT c.is_active) AS active_accounts_in_archived_companies
FROM users u LEFT JOIN companies c ON c.id = u.company_id;

SELECT count(*) AS pending_total,
  count(*) FILTER (WHERE i.expires_at <= CURRENT_TIMESTAMP) AS stale_pending,
  count(*) FILTER (WHERE i.role = 'super_admin') AS pending_global,
  count(*) FILTER (WHERE i.role NOT IN ('super_admin', 'company_admin', 'company_user')
    OR (i.role = 'super_admin' AND i.company_id IS NOT NULL)
    OR (i.role <> 'super_admin' AND c.is_active IS NOT TRUE)) AS invalid_destinations
FROM invitations i LEFT JOIN companies c ON c.id = i.company_id
WHERE i.status = 'pending';
COMMIT;
