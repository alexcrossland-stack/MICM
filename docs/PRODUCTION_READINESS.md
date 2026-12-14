# Production Readiness Gap Tracker

Use this tracker to decide whether MICM Maturity Hub is ready for a production pilot or wider launch. It complements the deployment runbook in `docs/PRODUCTION_DEPLOYMENT.md` and the pilot onboarding guide in `docs/PILOT_ONBOARDING.md`.

## Status Summary

| Area | Status | Launch requirement |
|---|---|---|
| Security | Open | Role access, tenant isolation, demo-auth lockout, and audit logging reviewed in staging |
| Data protection / GDPR | Open | Data controller/processor responsibilities, retention, export, and deletion process agreed |
| Hosting | Open | Production host, domains, TLS, runtime configuration, and deploy ownership confirmed |
| Monitoring | Open | Health checks, uptime alerts, error review, and incident escalation defined |
| Backup / restore | Open | Automated backups enabled and restore tested against a non-production database |
| Staging validation | Open | Staging runs the release commit and passes the full smoke checklist |
| Pilot acceptance | Open | Pilot success criteria, users, companies, and acceptance owner confirmed |
| User onboarding | Open | Super Admin setup, Company Admin onboarding, invitations, and support materials ready |
| Support process | Open | Support contact, triage process, severity levels, and response expectations agreed |
| Go / no-go | Open | Named decision owner confirms all blocking gaps are closed or accepted |

Status values:

- `Open`: not yet verified or owner not assigned.
- `In progress`: owner assigned and work underway.
- `Ready`: verified for launch.
- `Accepted risk`: explicitly approved by the go/no-go owner.

## Security

### Pilot membership release gate

Keep new invitations and company transfers on hold until the release owner
records a go decision. This is an operator instruction, not a software switch.
Notify every authorised administrator, record acknowledgement privately, and
escalate if the hold cannot be enforced. Do not proceed with invitations while
there is a discrepancy.

1. The identity owner compares active global administrators and pending
   invitations against the approved roster in the restricted operator system.
   Review roles, destination companies, verified recipients and expiry dates.
   An aggregate count alone does not establish that the identities match.
2. Use [the read-only counts](sql/membership-preflight.sql) with a restricted
   database connection, e.g. `psql -X -v ON_ERROR_STOP=1 -f docs/sql/membership-preflight.sql`
   using an approved connection profile. Never supply credentials on the command line.
3. Recheck immediately before changing invitation handling. Investigate unmatched
   memberships or stale invitations with the identity owner. Arrange approved
   cancellation and replacement of outstanding links before incompatible changes.
   Do not automatically demote users, suppress evidence or revoke valid links.
4. Verify separate staging identity provider, database and controlled mailboxes
   for each role. Keep names, addresses, links and screenshots out of Git.

Record UTC time, owner, counts, acknowledgement, roster reconciliation result,
exceptions and restricted evidence reference in the operator log. A missing
owner, unresolved link, no active global administrator, invalid mapping, or
an unverified staging boundary blocks expansion. Recheck after every role change.

### Application checks

- [ ] Production uses `NODE_ENV=production`.
- [ ] Demo auth flags are unset or `false` in production.
- [ ] `POST /api/demo/sign-in-token` returns 404 in production.
- [ ] Super Admin, Company Admin, and Company User permissions are smoke-tested.
- [ ] Tenant isolation is smoke-tested with at least two companies.
- [ ] `GET /api/audit-logs` is accessible only to Super Admin.
- [ ] Audit metadata is reviewed to confirm it avoids credential material and unnecessary personal data.
- [ ] Production Clerk keys are live keys from the production Clerk application.
- [ ] No development, staging, or demo users are promoted into production by mistake.

## Data Protection / GDPR

- [ ] Confirm the lawful basis for storing user profile, company, assessment, score, action, target, evidence note, and audit data.
- [ ] Confirm who is the data controller and who acts as processor for hosted infrastructure and Clerk.
- [ ] Document data retention expectations for assessments, audit logs, invitations, and evidence notes.
- [ ] Document how a data export request will be handled.
- [ ] Document how a deletion or correction request will be handled.
- [ ] Confirm production data is not copied into local development or demo environments.
- [ ] Confirm production support access is limited to named operators.
- [ ] Confirm privacy notice and user-facing terms are ready for the pilot audience.

## Hosting

- [ ] Production hosting platform is selected and owner is named.
- [ ] Production domain is configured.
- [ ] TLS is active and redirects insecure traffic.
- [ ] Required environment variables are configured in the platform secret manager.
- [ ] API and frontend routing are verified for `/api/*` and SPA fallback routes.
- [ ] Production build steps are documented and repeatable.
- [ ] Deployment ownership and release window are agreed.

## Monitoring

- [ ] `GET /api/healthz` is reachable from outside the hosting platform.
- [ ] Uptime monitoring is configured for the public application URL.
- [ ] Error logs are accessible to the support owner.
- [ ] Slow or failed requests can be investigated from platform logs.
- [ ] Alert recipient and escalation path are defined.
- [ ] Incident notes location is agreed.

## Backup And Restore

- [ ] Production database backups are enabled.
- [ ] Backup frequency and retention are documented.
- [ ] A restore has been tested into a non-production database.
- [ ] Restore steps and owner are documented.
- [ ] Migration rollback approach is understood: prefer application rollback plus corrective migration unless a tested database rollback exists.

## Staging Validation

- [ ] Staging is using the release commit intended for production.
- [ ] Staging environment variables are separate from production.
- [ ] Staging database migrations have been applied successfully.
- [ ] Staging smoke checklist in `docs/PRODUCTION_DEPLOYMENT.md` passes.
- [ ] Staging includes representative fake data or approved test data only.
- [ ] No production data is present in staging unless explicitly approved through the data protection process.

## Pilot Acceptance

- [ ] Pilot companies and users are named.
- [ ] Pilot success criteria are written down.
- [ ] Required pilot workflows are agreed: login, assessment, evidence notes, targets, reports, exports, analytics, Programme Intelligence, and tenant isolation.
- [ ] Pilot onboarding steps in `docs/PILOT_ONBOARDING.md` are complete.
- [ ] Known limitations are documented for pilot users.
- [ ] Acceptance owner is named.
- [ ] Acceptance decision is recorded before wider rollout.

## User Onboarding

- [ ] First Super Admin account is created and verified.
- [ ] Company Admin invitation process is verified.
- [ ] Company User invitation process is verified.
- [ ] Onboarding instructions in `docs/PILOT_ONBOARDING.md` are ready for pilot users.
- [ ] Support contact and expected response route are included in onboarding materials.
- [ ] Demo credentials are not used in production onboarding.

## Support Process

- [ ] Support owner is named.
- [ ] Support inbox, channel, or ticket process is ready.
- [ ] Severity definitions are agreed.
- [ ] Response expectations are agreed for pilot users.
- [ ] Common troubleshooting notes are documented for login, invitations, assessment access, export downloads, and tenant access concerns.
- [ ] Escalation process exists for suspected data leak, auth failure, or production outage.

## Expansion decision

Default decision: **Hold additional onboarding** until the
[pilot acceptance gates](PILOT_ACCEPTANCE_CHECKLIST.md#go--no-go-signoff)
and launch requirements below are evidenced. The template is not a record
of completed checks.

1. Pilot owner records the intended roles, company scope and approved
   participant reconciliation in the restricted release record.
2. Privacy owner records notice, contact correction, retention, export and
   deletion procedures for stakeholder contacts, evidence, audit history,
   downloaded reports and backup copies. Define who may authorise exceptions.
3. Support owner confirms support hours, named deputy, response targets,
   escalation and a tested incident route. Release owner records the exact
   source, CI, rollback, restore, monitoring and live read-only evidence.
4. Decision owner signs and dates a Go or No-go for one additional company
   only. Suspend invitations on an access failure, missed recovery objective,
   unknown version or incorrect report. Re-evaluate if the build changes.
5. Review the first completed cycle and support feedback before another
   cohort. General availability requires separate capacity, accessibility,
   privacy and service-ownership sign-off.

## Go / No-Go Criteria

Production launch can proceed only when:

- [ ] Security and tenant-isolation checks are `Ready`.
- [ ] Production database backup and restore are `Ready`.
- [ ] Production Clerk setup is `Ready`.
- [ ] Staging validation is `Ready`.
- [ ] Pilot acceptance owner has approved the release.
- [ ] Support process is ready for pilot users.
- [ ] No unresolved blocker exists for data protection, hosting, monitoring, or rollback.
- [ ] Any accepted risks are documented with owner, expiry date, and mitigation.

No-go triggers:

- Demo auth is reachable in production.
- Production migration process is unverified.
- Production backup cannot be confirmed.
- Tenant isolation smoke checks fail.
- Production Clerk configuration is incomplete.
- No named support owner exists.
- The go/no-go owner is unavailable or has not approved the release.
