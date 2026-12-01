# Ledgerline runbook

Ledgerline is a concept build by Shipwright Labs. All data is synthetic. The public demo resets
nightly and wipes any changes made there. The owner handles account setup, deploys, and key
changes.

## Environments and configuration

| Variable           | Where                                     | Meaning                                                                                                                                                   |
| ------------------ | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`     | Netlify runtime and local deploy commands | Neon connection URL. Use the app role at runtime and the owner role for migrations. If unset, the app uses local PGlite.                                  |
| `DEMO_MODE`        | Netlify runtime and local demo commands   | Set to `1` for the public demo and to `0` for a real deployment. Local first-visit seeding is on by default. Reset and `seed:db` require an explicit `1`. |
| `DEMO_RESET_TOKEN` | Netlify runtime for the public demo       | Secret shared by the scheduled and background functions.                                                                                                  |
| `PGLITE_DIR`       | Local only                                | PGlite data directory. The default is `.data/pglite`.                                                                                                     |

`.env.example` lists the variable names. Supply credentials through the deploy environment
or the local process environment.

## Deploy on Netlify with Neon

1. **Create the Neon project and roles** (untested on real Netlify/Neon). Use a dedicated,
   disposable database for the public demo. Create a migration owner and a separate runtime
   role, using `ledgerline_owner` and `ledgerline_app` or adapting the role names in the
   grants. Create the runtime role with SQL so it can log in without inheriting elevated
   Neon console role privileges.
2. **Run migrations** (untested on real Netlify/Neon). In a trusted local shell, set
   `DATABASE_URL` to the owner's direct Neon connection URL and run `npm run db:migrate`.
   This installs the schema, deferred balance checks, append-only triggers, and demo functions.
3. **Apply runtime grants** (untested on real Netlify/Neon). For a real deployment, run
   [`docs/db-roles.sql`](docs/db-roles.sql) as the owner. It limits runtime table access and
   drops `demo_reset` and `demo_tamper_audit_event`. For the disposable public demo, apply the
   grants in that file and omit the two `DROP FUNCTION` statements. Keep schema creation
   privileges with the owner and limit execution of the retained demo functions to the app
   role and owner.
4. **Seed the disposable demo** (untested on real Netlify/Neon). In the trusted shell, switch
   `DATABASE_URL` to the demo app role's URL, set `DEMO_MODE=1`, and run
   `npm run seed:db`. It wipes and reseeds the migrated database in one transaction and
   prints counts. `npm run seed` generates fixture files.
5. **Configure and publish the Netlify site** (untested on real Netlify/Neon). Import the repo
   with Ledgerline as the project directory. Set `DATABASE_URL` to the runtime app role's
   URL, `DEMO_MODE` to `1`, and `DEMO_RESET_TOKEN` to a generated secret in the Netlify UI.
   Make the variables available to Functions at runtime. For a real deployment, use
   `DEMO_MODE=0` and leave the token unset. Use separate disposable databases and tokens for
   demo previews. The checked-in configuration builds on Node 22 with the Next.js adapter
   and bundles the sample files and migrations.
   [Netlify function environment variables](https://docs.netlify.com/build/functions/environment-variables/)
6. **Smoke-test the deployed site** (untested on real Netlify/Neon). Check that `/` and the
   walkthrough links load, `/ledger` shows a zero difference, and the chain verification on
   `/audit` succeeds. Confirm the security headers and per-request CSP nonce on the deployed
   pages, then exercise the sample import and audit form to confirm they work with that policy.
   Run the Playwright smoke tests with `PLAYWRIGHT_BASE_URL` set to the deployed URL.

## Nightly reset

The scheduled function runs daily at 03:00 UTC on the published deploy and skips dispatch
unless demo mode and the reset token are configured. It sends an authenticated POST to the
background function using Netlify's runtime site URL. The background function validates the
token, then wipes the disposable database and restores the original sample data in one
transaction. A failed reset rolls back.

- **Verify dispatch and completion** (untested on real Netlify/Neon). On the public demo site,
  run the scheduled function from Netlify's Functions page and check both function logs.
  HTTP 202 confirms dispatch. Look for `Demo reset completed` in the background log and
  confirm the audit verification and ledger balance on the site. Repeat after the first
  automatic run. A manual invocation from a preview can still target the published site
  because Netlify's runtime `URL` points to the primary site.
  [Netlify scheduled functions](https://docs.netlify.com/build/functions/scheduled-functions/)

## Rollback

- **App** (untested on real Netlify/Neon). In Netlify's Deploys view, open a previous
  successful deploy and select **Publish deploy**. Check that its database schema and
  credentials are compatible before publishing. This rolls back the app and functions.
  [Netlify deploy rollback](https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/)
- **Data** (untested on real Netlify/Neon). Correct a wrong posting with a reversing entry so
  the original remains in the append-only ledger. Use the app's resolution actions where applicable.
- **Schema** (untested on real Netlify/Neon). Apply a corrective migration as the owner.
  Use a Neon recovery branch within the available restore window if you need a database
  snapshot for investigation.

## Rotate keys

- **Neon password** (untested on real Netlify/Neon). Rotate the runtime role password in
  Neon, update `DATABASE_URL` in the Netlify UI, and create a fresh deploy. Run the smoke
  checks and confirm both the app and reset function can connect.
- **Reset token** (untested on real Netlify/Neon). Replace `DEMO_RESET_TOKEN` in the Netlify
  UI and create a fresh deploy so both functions pick it up together. Verify dispatch and
  completion. Review access to old deploy URLs if rotating after exposure, since Netlify
  environment values are captured at deploy time.
  [Netlify function environment variables](https://docs.netlify.com/build/functions/environment-variables/)

## Free-tier limits

- Netlify functions can cold-start, so the first request after inactivity may be slower.
  The scheduled function has a 30-second limit, so it hands off to a background function,
  which has up to 15 minutes.
  [Scheduled functions](https://docs.netlify.com/build/functions/scheduled-functions/) ·
  [Background functions](https://docs.netlify.com/build/functions/background-functions/)
- Track Netlify's function invocation and build-minute quotas where the plan uses them.
  Current credit-based plans meter function compute and production deploys through shared
  credits. Check the limits for the site's plan, including background function availability.
  [Netlify function usage](https://docs.netlify.com/build/functions/usage-and-billing/) ·
  [Netlify credits](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/how-credits-work/)
- Neon's free-tier compute auto-suspends when idle. The first request can be slow while
  the database wakes up. Limits change, so check each vendor's current pages before relying
  on the free tier. [Neon plans](https://neon.com/pricing) ·
  [Neon scale to zero](https://neon.com/faster)

## What the signals mean

| Signal                                            | Meaning                                                                                            | Action                                                                                                                                     |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Error `ledgerline: journal entry … is unbalanced` | Something tried to commit an entry whose debits ≠ credits. The DB refused it; nothing was written. | Bug in a posting rule or a manual SQL attempt. Find the caller in logs; do not bypass the trigger.                                         |
| Error `ledgerline: … is append-only`              | An UPDATE/DELETE/TRUNCATE hit the ledger or audit log. Refused.                                    | Someone tried to edit history. Investigate who; corrections are reversing entries.                                                         |
| `/audit` "Chain broken at seq S (kind)"           | An audit event was modified, deleted, inserted or reordered outside the app.                       | Treat as a security incident: snapshot the DB (Neon branch), compare with the last exported anchor (head seq + hash), find the write path. |
| Trial balance difference ≠ 0                      | Should be impossible (DB-enforced).                                                                | Stop imports; open an incident.                                                                                                            |
| Exceptions queue growing                          | Normal operations: unmatched deposits/ERAs, mismatches, recoupments.                               | Work the queue on `/exceptions`; each resolve posts balanced entries and an audit event.                                                   |
| Import says "already imported"                    | The file hash was seen before. Nothing changed (idempotent).                                       | None.                                                                                                                                      |
| Rows quarantined on import                        | A line failed validation (bad date/amount/format). It was not posted.                              | Inspect on `/imports`, fix the source file, re-import.                                                                                     |

## Monitoring

- **Set up alerts** (untested on real Netlify/Neon). Add an uptime check on `/`, Sentry for
  server errors, Netlify deploy failure notifications, and usage alerts for both services
  where the plans support them.
- **Watch the nightly reset** (untested on real Netlify/Neon). Alert on background failures
  or a missing `Demo reset completed` entry after the reset window. Check both function
  logs before retrying the reset.
- **Anchor the audit trail for a real deployment** (untested on real Netlify/Neon). Schedule
  verification and export the latest sequence and hash to storage outside the database.
  Compare against the last exported anchor when investigating a broken chain.

## Automated provisioning (untested on real Neon/Netlify)

`deploy/provision.json` describes the Neon project, roles, env vars and setup commands for the
studio's provisioning tool. Setup runs `db:migrate`, then `db:grants` (`deploy/demo-grants.sql`:
the least-privilege app role for the **disposable demo** database, which keeps `demo_reset()` and the
tamper function) and `seed:db`. The unit test `src/lib/roles-grants.test.ts` shows the app role can
run the full nightly reset and cannot delete ledger rows.
