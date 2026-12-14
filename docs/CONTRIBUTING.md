# Contributing and Quality Checklist

This document describes the quality checks that every contributor (human or AI agent) must complete before opening a pull request or considering a task done.

---

## Before You Push

Start with a clean checkout of your proposed commit, Node 24 and the pnpm
version pinned in `package.json`. First provision a **disposable** local
PostgreSQL 16 database named `micm_questions_test` as described in
[Assessment Question Management](ASSESSMENT_QUESTIONS.md#contributor-validation).
The integration tests reset its public schema. Never point them at shared data.
Export `MICM_QUESTION_TEST_DATABASE_URL` with that instance's loopback URL
and confirm the host, port and database before running tests.

```bash
git diff --check origin/main...HEAD
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm --filter @workspace/api-spec run codegen
pnpm --filter @workspace/db run generate
printf '%s\n' 'export * from "./generated/api";' | diff -u - lib/api-zod/src/index.ts
git status --porcelain=v1 --untracked-files=all  # must be empty, including new migrations
MICM_QUESTION_TEST_DATABASE_URL="${MICM_QUESTION_TEST_DATABASE_URL:?Set the disposable database URL}" pnpm test
pnpm run typecheck
pnpm --filter @workspace/api-server run build
PORT=3001 BASE_PATH=/ pnpm --filter @workspace/micm-platform run build
```

Stop on failures or unexpected changes. Review and commit intended generated
outputs, then repeat from a clean checkout. Vitest and Supertest use mocked
Clerk auth; no production secrets or demo flags are needed. Without the test
URL, the PostgreSQL migration and locking tests are skipped, not validated.

Frontend smoke coverage is also included in Vitest. It renders key pages with mocked auth/API data to check route-level UI, role visibility, exports, Programme access, assessment review, and evidence notes without a browser, Clerk tenant, database, or production data. Run only those smoke tests with:

```bash
pnpm run test:frontend-smoke
```

Audit log events are recorded server-side for admin and security-relevant mutations. Keep metadata minimal and safe: include IDs, event context, status/role transitions, and boolean flags, but never include credential material, auth headers, browser auth identifiers, invite links, or unnecessary personal data.

## CI and protected main

[CI](../.github/workflows/ci.yml) checks PR whitespace from the merge base of
the event's base and head SHAs to the PR head. It tests and builds GitHub's
proposed merge commit. On pushes to `main`, it compares the exact before and
after commits and builds the latter. Missing comparison commits fail the job.
The successful run summary records the validated SHA. A PR result is not proof
that a later release SHA passed. Deployment currently runs independently on
push: treat merging as a release and verify the deployed SHA separately.

Repository maintainers must verify these rules in GitHub; workflow YAML
alone does not enforce them:

1. Run `actionlint .github/workflows/ci.yml` and confirm the `Validate` job
   appears on a PR before making it required. Introduce any future dependent
   workflows first and confirm they run before requiring them.
2. Protect `main`: require PRs, the GitHub Actions `Validate` check, an
   up-to-date branch and independent approval. Dismiss stale approvals.
   Require owner review of workflows, deployment, authentication, tenant
   access and migrations. Verify the rules cover bypass permissions.
3. On a disposable PR, separately introduce committed trailing whitespace
   and a broken build. Verify each fails the expected step and blocks merging
   even when the PR is otherwise eligible. Remove the failures, rebase and
   confirm a fresh run and review are required. Close without merging.
4. Attach the validated SHA, checks, reviewer, rollback steps and remaining
   risks to the draft PR. After any rebase, repeat validation on the new revision.

---

## Manual Smoke Test Checklist

Complete the following against a running local or staging environment with all three demo accounts.

### 1. Authentication

- [ ] Sign in as Super Admin (`superadmin.demo@micm.local`)
- [ ] Sign in as Company Admin (`companyadmin.demo@micm.local`)
- [ ] Sign in as Company User (`companyuser.demo@micm.local`)
- [ ] Sign out clears the session and redirects to `/sign-in`
- [ ] Accessing a protected route while unauthenticated redirects to `/sign-in`

### 2. Role Access Control

**Super Admin must be able to:**
- [ ] View the Companies page and see all companies
- [ ] View the Users page and see users across all companies
- [ ] View any company's assessments
- [ ] See the cross-company radar on Dashboard and Reports

**Company Admin must be able to:**
- [ ] View and manage their own company's assessments
- [ ] Assign users to assessments
- [ ] Activate and complete assessments
- [ ] See their own company's reports and radar
- [ ] NOT see other companies' data (verify no cross-company data leaks)

**Company User must be able to:**
- [ ] See their assigned assessments
- [ ] Take an active assessment
- [ ] Submit scores and lightweight text evidence notes per criterion
- [ ] NOT see the Companies or Users management pages

### 3. Tenant Isolation

- [ ] Sign in as Company Admin for Company A — confirm no records from Company B appear anywhere (assessments, users, actions, reports)
- [ ] Attempt to access `/api/assessments?companyId=<other_company_id>` as Company Admin — confirm 403 or filtered response
- [ ] Sign in as Company User — confirm they can only see assessments they are assigned to

### 4. Assessment Lifecycle

- [ ] Create a new assessment (draft)
- [ ] Activate the assessment
- [ ] Assign a Company User to the assessment
- [ ] Take the assessment as the assigned user — score all criteria across all six domains
- [ ] Verify the inline score hint (`SelectedScoreHint`) appears below the selected button
- [ ] Verify the scoring guide panel appears above the criteria for each domain
- [ ] Save progress mid-way and return — confirm scores are persisted
- [ ] Submit the assessment and confirm status changes
- [ ] Mark the assessment as completed

### 5. Scoring Guidance Verification

- [ ] The scoring guide panel (0–4 scale with full definitions) is visible above criteria in TakeAssessment
- [ ] Selecting a score shows the inline hint with the correct definition (not just the number)
- [ ] The compact score scale legend (5-column grid) appears below the radar chart on AssessmentDetail
- [ ] The compact score scale legend appears below the radar on the Dashboard
- [ ] The compact score scale legend appears below both radar cards on Reports

### 6. Radar and Charts

- [ ] After completing an assessment, the Results Radar on AssessmentDetail renders with domain scores
- [ ] The Maturity Radar on the Dashboard shows the correct overlay for the company
- [ ] Multi-assessment overlay: selecting 2–4 assessments shows all overlaid on a single radar
- [ ] The progress over time line chart appears on Reports when more than one assessment cycle is completed

### 7. Super Admin Cross-Company Radar

- [ ] Sign in as Super Admin
- [ ] On Dashboard: the cross-company `CompanyMultiSelect` is visible
- [ ] Selecting 2 companies shows both overlaid on the radar with correct labels
- [ ] Selecting 4 companies works (maximum overlay limit)
- [ ] Selecting a 5th company is blocked by the UI (MAX_OVERLAYS = 4)
- [ ] On Reports: same cross-company radar section is present and functional

### 8. Actions

- [ ] Create an action with priority, due date, and domain
- [ ] Update action status (open → in-progress → completed)
- [ ] Confirm actions are scoped to the correct company

### 9. Invitations

- [ ] Generate an invitation link as Company Admin
- [ ] Open the invitation link in an incognito window
- [ ] Accept the invitation — confirm the new user is created with the correct company association

### 10. Demo Mode Isolation

- [ ] Confirm `POST /api/demo/sign-in-token` returns 404 when `ENABLE_DEMO_AUTH` is unset or false
- [ ] Confirm `POST /api/demo/sign-in-token` returns 200 in development only when `ENABLE_DEMO_AUTH=true`
- [ ] Confirm `POST /api/demo/sign-in-token` returns 404 when `NODE_ENV=production`
- [ ] Confirm `GET /api/demo/status` returns 200 only when demo auth is enabled outside production
- [ ] Confirm the demo credentials panel is visible only when `VITE_ENABLE_DEMO_AUTH=true` and `/api/demo/status` returns 200
- [ ] Confirm the demo credentials panel is not visible when `/api/demo/status` returns 404

---

## API Contract Consistency Check

When making API changes, verify:

- [ ] Every new endpoint is defined in `lib/api-spec/openapi.yaml` with correct request/response schemas
- [ ] Codegen was run after spec changes: `pnpm --filter @workspace/api-spec run codegen`
- [ ] The route handler uses the generated Zod schema for input validation
- [ ] The response shape matches the schema (no extra or missing fields)
- [ ] `lib/api-zod/src/index.ts` contains only `export * from "./generated/api";`

When changing report exports, also verify:

- [ ] Export query parameters are defined in OpenAPI before route changes
- [ ] Company Admins can export only their own company reports
- [ ] Super Admins can export cross-company reports where the route allows it
- [ ] Company Users cannot export reports unless the product explicitly grants that workflow
- [ ] CSV/PDF renderers use the shared report composition layer instead of duplicating business logic
- [ ] Unsupported templates and export formats return a validation error

---

## Database Change Checklist

- [ ] New table or column added to `lib/db/src/schema/`
- [ ] Exported from `lib/db/src/schema/index.ts`
- [ ] Migration generated with `pnpm --filter @workspace/db run generate`
- [ ] Generated SQL in `lib/db/migrations/` reviewed for destructive operations
- [ ] Migration applied locally with `DATABASE_URL=<local_dev_url> pnpm --filter @workspace/db run migrate`
- [ ] `pnpm run typecheck` passes cleanly
- [ ] Seed scripts updated if new required data is expected

Use `pnpm --filter @workspace/db run push:dev` only for disposable local databases while prototyping. Do not use schema push for staging or production.

For richer local or staging validation, use the fake DB-only staging/demo seed documented in `docs/STAGING_DEMO_DATA.md`. It requires `ENABLE_STAGING_DEMO_SEED=true`, refuses `NODE_ENV=production`, and must never be run against production databases.

---

## Security Checklist

- [ ] No secrets, API keys, or passwords committed (check `.env` is gitignored)
- [ ] Tenant isolation enforced: all DB queries for Company Admin / Company User filter by `companyId`
- [ ] Demo endpoint returns 404 in production (`NODE_ENV === "production"`)
- [ ] Demo endpoint returns 404 unless `ENABLE_DEMO_AUTH=true` outside production
- [ ] New routes that require authentication include Clerk auth middleware
- [ ] New Super Admin routes check `role === "super_admin"` explicitly

---

## Code Style Notes

- No `console.log` in server code — use `req.log` or the `logger` singleton
- No emojis in UI text unless explicitly requested by a product stakeholder
- SME-friendly language — avoid technical jargon in user-facing labels and error messages
- Dark mode must work: any new UI component must use Tailwind semantic colour tokens (`text-foreground`, `bg-card`, `border-border`) rather than hardcoded colours
- New components go in `artifacts/micm-platform/src/components/`; new pages go in `artifacts/micm-platform/src/pages/`
- Update `App.tsx` routing when adding a new page
