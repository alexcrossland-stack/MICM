-- Aggregate evidence only. Run on the snapshot/source and isolated restore.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SELECT (SELECT count(*) FROM drizzle.__drizzle_migrations) AS migrations,
  (SELECT count(*) FROM companies) AS companies,
  (SELECT count(*) FROM users) AS users,
  (SELECT count(*) FROM invitations) AS invitations,
  (SELECT count(*) FROM domains) AS domains,
  (SELECT count(*) FROM categories) AS categories,
  (SELECT count(*) FROM criteria) AS criteria,
  (SELECT count(*) FROM assessment_cycles) AS assessments,
  (SELECT count(*) FROM assessment_assignees) AS assignees,
  (SELECT count(*) FROM assessment_questions) AS snapshots,
  (SELECT count(*) FROM scores) AS scores,
  (SELECT count(*) FROM criterion_notes) AS notes,
  (SELECT count(*) FROM actions) AS actions,
  (SELECT count(*) FROM maturity_targets) AS targets,
  (SELECT count(*) FROM audit_logs) AS audit_events;
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM scores s LEFT JOIN assessment_questions q
      ON q.id = s.assessment_question_id AND q.assessment_id = s.assessment_id
    WHERE s.score NOT BETWEEN 0 AND 4 OR q.id IS NULL OR NOT q.is_included
  ) OR EXISTS (
    SELECT FROM criterion_notes n LEFT JOIN assessment_questions q
      ON q.id = n.assessment_question_id AND q.assessment_id = n.assessment_id
    LEFT JOIN assessment_cycles a ON a.id = n.assessment_id
    WHERE q.id IS NULL OR a.company_id IS DISTINCT FROM n.company_id
  ) OR EXISTS (
    SELECT FROM assessment_cycles a WHERE a.status IN ('active', 'completed')
      AND NOT EXISTS (SELECT FROM assessment_questions q
        WHERE q.assessment_id = a.id AND q.is_included)
  ) THEN
    RAISE EXCEPTION 'Restore failed assessment integrity checks';
  END IF;
END $$;
COMMIT;
