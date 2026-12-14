# GitHub-Managed VPS Deployment

**Manual only.** Merging the workflow neither deploys nor converts a running
checkout. Do not dispatch an older version of the workflow. Cancel any legacy
deployment queue before the change. Follow the [production runbook](PRODUCTION_DEPLOYMENT.md)
and keep traffic isolated from customers during the switch, allowing the
verification probes and approved operators through the real public routes.

## Before merge and first use

1. Confirm protected main, required push CI and reviewed changes to deployment
   code. Restrict the GitHub `production` environment to main with independent
   reviewers and no self-approval. Stage the settings below there, keeping
   `MICM_VPS_RELEASES_ENABLED` unset until every prerequisite is signed off.
2. Check the VPS Ed25519 host public key and fingerprint through an independent
   trusted channel (provider console and operator record). Pin the verified key;
   never trust a key learned during deployment. Stop and reverify on rotation.
3. Rehearse with synthetic data on isolated staging (separate Clerk, mail,
   database and keys). Use the same release script, staging origin and staging
   host lock, never the production dispatch. Prove a successful switch, a stale
   API and a stale web response with HTTP 200, a failed restart, rollback,
   sign-in and reboot persistence. Record both SHAs and redacted results.
4. **Legacy layout is a blocker.** A separate, approved bootstrap change must
   prepare and verify a stamped, safe initial pair and a recovery path. Do not
   fabricate a marker for an old build. No unattended first switch, fallback to
   in-place deployment, force push, branch downgrade or rebuild of a live tree.
   If no compatible safe baseline exists, keep the gate closed.

| Environment setting | Required value |
|---|---|
| Secret `VPS_HOST`, `VPS_USER` | Hostname or IPv4 and dedicated deploy account |
| Secret `VPS_SSH_KEY` | Dedicated deploy private key; install its public key on the VPS |
| Secret `VPS_HOST_KEY` | Exactly `ssh-ed25519 BASE64`, no hostname, comment or newline |
| Secret `VPS_APP_PATH` | Absolute physical release control directory on the VPS |
| Variable `MICM_PUBLIC_ORIGIN` | Approved HTTPS origin, no path or trailing slash |
| Variable `MICM_VPS_RELEASES_ENABLED` | Literal `true` only after operator approval |

Keep application secrets on the host. Never print environment files, PM2
environment dumps, private keys, database URLs or raw child-process errors.

## Host preflight

- Use a dedicated, access-controlled, full Git clone at `VPS_APP_PATH` with
  trusted read-only `origin` for this repository, independently pinned upstream
  access, Node 24, pinned pnpm, Git, PM2 and flock. Keep the noninteractive
  deployment shell clean. Reserve disk for old, new and failed releases.
- Each `releases/<full-sha>` is a separate detached Git worktree with its own
  builds and installed dependencies. Keep these immutable. `current` must be an
  absolute symlink to the verified active directory. No other process may move it.
- PM2 names stay `micm-api` and `micm-web`. Configure stable launchers **outside**
  the releases that resolve `current` anew on every restart, including reboot.
  API runs `artifacts/api-server/dist/index.mjs` on 3000; web serves
  `artifacts/micm-platform/dist/public` with the existing SPA settings and web
  port. Confirm actual PM2 paths, Nginx upstreams, root routing, headers and
  cache bypass for HTML and health. Never rely on restart to change a fixed cwd.
- Protect `.env.production` in the control directory (mode 0600, plain Node
  dotenv syntax, no shell expansion). Require production mode, database and
  Clerk keys, matching frontend publishable key, both demo flags absent or
  false, `BASE_PATH=/` and `PORT` equal to the **web** port, distinct from 3000.
  Verify effective configuration on both launchers; do not change it mid-run.
  The API retains startup validation and receives a separate port override.

## Release procedure

1. Confirm a restorable backup and named recovery owner, baseline and reviewed
   forward migrations, [question preflight](ASSESSMENT_QUESTIONS.md), exact
   staging results, maintenance window and independent rollback approval.
   The current build must remain compatible with the migrated database and
   safe for access and invitation handling. Otherwise stop and escalate.
2. On the host, stage a protected `approve-release` file (mode 0600) in the control directory:
   one line `<current-full-sha> <candidate-full-sha>` (lowercase, single space).
   This explicitly approves **both** promotion and automatic restoration of that
   exact pair on switch failure. Remove it to revoke approval; clear after each
   attempt. Keep a separate operator record of the decision and evidence.
3. Dispatch **Deploy VPS** on main after **CI / Validate** succeeds for the main
   push SHA. Approve that SHA in GitHub. A superseded dispatch is a skip, not
   proof of deployment. The workflow pins SSH and uses a nonblocking host lock.
4. The script verifies the old pair, requires a forward descendant, builds both
   artifacts in a fresh checkout and rechecks main before migrating via
   `pnpm --filter @workspace/db run migrate` and before switching. Never use
   schema push. It atomically replaces the shared symlink, restarts both PM2
   services and saves only after verification. Restarts are not atomic.
5. Require **Release: verified** and record the full SHA, CI/deployment run links,
   prior directory, migration status, operator and timestamps. Check from
   outside the VPS too: public and loopback `/api/healthz` must return 200,
   both statuses `ok` and `commit` matching the first 12 hex characters;
   `/` must return 200 and the exact full SHA in `meta[name=micm-release]`.
   Probes reject redirects, retry eight times with four-second request limits.
   Complete read-only smoke including sign-in before releasing traffic.

## Nginx Static Frontend Security Headers

The repository does not own the live Nginx site file. Keep the active VPS
configuration under `/etc/nginx/sites-available/` and manage it through the
server change process.

The frontend and static asset responses should carry the same browser hardening
headers as the API responses. Add these headers inside the HTTPS `server` block
that serves `app.micm-mm.com`, so they apply to `/`, `/sign-in`, static assets,
and proxied API responses:

```nginx
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()" always;
```

Do not add secrets, database URLs, Clerk keys, or environment values to the Nginx
configuration. Do not loosen the `/api` proxy, Clerk routing, demo-auth lockout,
or CORS behavior while applying these headers.

Suggested VPS commands:

```bash
sudo cp /etc/nginx/sites-available/micm /etc/nginx/sites-available/micm.$(date +%Y%m%d%H%M%S).bak
sudo nano /etc/nginx/sites-available/micm
sudo nginx -t
sudo systemctl reload nginx
```

If the active site file has a different name, identify it first:

```bash
sudo nginx -T | grep -n "server_name app.micm-mm.com"
ls -l /etc/nginx/sites-enabled/
```

Verify after reload:

```bash
curl -I https://app.micm-mm.com/
curl -I https://app.micm-mm.com/sign-in
curl -I https://app.micm-mm.com/api/healthz
```

Each response should include:

- `Strict-Transport-Security: max-age=31536000; includeSubDomains`
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`

## Failure and rollback

- Stop promotion and keep traffic isolated. Preserve failed and previous
  directories, run links, phase, times and sanitized probe results. Build or
  migration failure never switches the link. Check the migration ledger before
  any retry, including a superseded run. Never reuse a failed directory.
- To retry the same commit, first revoke the release approval and acquire
  the exclusive host lock. Confirm the failed worktree is neither current
  nor the approved rollback release, has no live process or traffic, has
  the expected SHA and is clean. With operator approval use `git worktree
  move` in the control clone to move only that failed worktree to an unused
  quarantine path outside releases. Preserve its logs and files. Confirm
  `git worktree list` and the filesystem both show the candidate path free,
  release the lock, then repeat all preflight, CI and release-pair approval
  steps. If any check fails stop and investigate. Never force-remove a tree.
- A failed restart, verification or PM2 save attempts to restore **only** the
  pre-approved previous pair while approval and expected paths still match.
  Even a verified restoration fails the promotion. An interruption, revoked
  approval or failed recovery requires immediate operator intervention.
- For later smoke failure, take the same host lock and independently reconfirm
  compatibility, prior identity, invitation safety and authorisation. Only
  then atomically replace `current` with an absolute symlink to the retained
  pair (temporary symlink then same-directory `mv -T` on Linux). Restart both
  stable PM2 launchers with the reviewed environment and original ports.
  Repeat loopback and public identity, database, demo lockout and sign-in
  checks for the previous revision before PM2 save or reopening traffic.
- If uncertain, incompatible or unsafe, isolate affected functions and escalate
  for a reviewed forward fix. Never automatically reverse migrations, restore
  data or re-enable unsafe invitation behaviour. Do not blindly rerun the job.

## Smoke-Test Checklist

After each successful deploy, verify:

- [ ] `GET /api/healthz` returns healthy status through the public URL.
- [ ] `/`, `/sign-in`, static assets, and `/api/healthz` include the expected security headers.
- [ ] PM2 shows `micm-api` and `micm-web` online.
- [ ] The sign-in page loads.
- [ ] Demo auth remains unavailable in production.
- [ ] Super Admin can load Dashboard, Reports, Analytics, and Programme Intelligence.
- [ ] Company Admin can load same-company Dashboard, Reports, Analytics, assessments, evidence notes, targets, and exports.
- [ ] Company User can load assigned assessments and permitted evidence notes.
- [ ] Company User cannot see export controls or Programme Intelligence.
- [ ] CSV, PDF, and Excel exports download for permitted admin roles.
- [ ] Assessment results and report pages render with approved internal accounts (seeded data only on staging).
- [ ] Cross-company direct access attempts are blocked for Company Admin and Company User roles.
- [ ] Clerk keys and allowed domains match the deployed staging or production environment.
