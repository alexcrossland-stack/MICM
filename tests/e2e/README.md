# Q1 pilot browser checks

## Local verification

From the workspace root after a frozen install, use Node 24 and the pinned pnpm:

```sh
pnpm exec playwright install chromium webkit
pnpm run test:pilot:types
pnpm test tests/e2e/staging.test.ts
pnpm run test:pilot:local
pnpm run test:pilot --list
```

The local command builds the real React screens into `.local/pilot-ui` with a
test-only Clerk alias. Playwright serves them from disk at `https://pilot.invalid`
and intercepts all requests. Sessions and writes are in memory only. The downloads
use the API's renderer with a synthetic report composition. These tests check UI
requests, responses and files, **not** Clerk, database persistence, authorization
or report selection. Never serve or deploy the test bundle. No database, keys,
demo flags or storage state are needed. Vitest runs the guards, not the browser specs.

## Signed-in staging

First confirm the operator has approved a disposable, root-mounted staging deployment,
its SHA, separate database, test Clerk tenant, isolated mail and same-origin
`/api/__clerk/` proxy. The sole allowed origin below is a constraint, not evidence
that a staging deployment exists there. Stop if it is not the verified environment.
No redirects to external identity providers, production sessions or demo sign-in.
Only GET/HEAD requests are forwarded outside the Clerk proxy. Export GETs can add
audit records. No fixture mutation or cleanup call is made by the suite.

Run with a display. Set `MICM_PILOT_NAMESPACE` to the operator's actual namespace
`q1-disposable-<eight lowercase hex digits>` (called N below; H is the suffix).
After completing the manual fixture gates below:

```sh
MICM_PILOT_RUN=true MICM_PILOT_ORIGIN=https://staging.micm-mm.com \
  MICM_PILOT_NAMESPACE="${MICM_PILOT_NAMESPACE:?approved namespace required}" \
  pnpm run test:pilot
```

Each engine prompts for normal Clerk sign-in in a fresh window per account
(two minutes each). Use only the prompted synthetic user. Run the whole serial
suite: later checks rely on earlier exports for audit evidence. A failed
prerequisite or skipped case is not a pass. Assigned-work assertions intentionally
target the approved A3 policy, including peer denial and no named score breakdown.
Do not relax them for an older deployment.

## Required manual gates

Use a new, isolated fixture for each rehearsal. Obtain operator approval before
any write. Never repurpose a shared catalogue, production copy or customer account.

1. Provision exactly two active companies `N-a`, `N-b` and eight users. MICM first
   name is N, last name is the account key: `global` (Super Admin, no company),
   `a-admin`, `a-user`, `a-peer`, `b-admin`, `b-user`, `b-peer`, `inactive`.
   Each company has one admin and two users; peers have no assignments.
   The inactive A user is disabled only in MICM. Verify Clerk recovery and inbox
   delivery separately; retain no links, credentials or identities in evidence.
2. In this disposable database start with exactly two included questions in one
   existing category, ID and display order `N-original`, `N-two`. Set A's only
   maturity target to 3 for that domain. As A admin create and activate `cycle-H`.
   As global, save zero for the first question, reload and check it survived.
   Confirm missing scores block completion. Add a-user after the global save:
   global stays assigned, zero is unchanged and inactive cannot be selected.
3. As a-user add `evidence-H` on the first question and submit [2, 4]. As global
   finish [0, 2]. Check completion, company-scoped Analytics, average 2.00 and gap
   1.00. Record snapshot IDs, values and note. Rename only the first standard
   question to `N-one` through the approved editor. Create A's unassigned
   `N-draft`. Check the draft uses the new wording, historical IDs, answers,
   wording and evidence are unchanged, and exports still describe `cycle-H`.
4. For each company create `<company name>-active` assigned only to its user and
   `<company name>-task` linked to that cycle and user. Close and reopen to Not
   Started as the assignee. Verify persisted status after reload. Verify peers and
   foreign admins cannot edit it and assignees cannot change title or ownership.
   Compare before/after as the owner on each denied write. Verify keyboard focus
   returns after dialogs and no stale content appears after switching accounts.
5. Run both browser projects. Check other report templates and compare values,
   dates, evidence and scale. On a separate representative synthetic cohort,
   record request and export duration and SQL counts from restricted staging
   instrumentation; never infer database performance from the offline tests.
6. Record deployed SHA, browser, case, role, expected/actual, timings and reviewer
   in restricted evidence. Redact logs; do not upload traces, local results,
   downloads or sessions. Close/revoke test sessions even on failure. Only the
   operator may dispose of the dedicated fixture after verification. Rollback
   of this test-only change is to revert its commit, not reverse schema or data.
