# Ledgerline runbook

Concept build by Shipwright Labs. All data is synthetic. This runbook describes how the demo
would be run in production on Vercel + Neon. Nothing here has been deployed yet: the owner does
every deploy, login and key change.

## Environments and configuration

| Variable       | Where                 | Meaning                                                                                                                   |
| -------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL` | Vercel (prod/preview) | Neon connection string for the **app role** (`ledgerline_app`). When unset, the app uses embedded PGlite in `PGLITE_DIR`. |
| `PGLITE_DIR`   | local only            | PGlite data directory (default `.data/pglite`).                                                                           |
| `DEMO_MODE`    | all                   | `1` (default): seeds the synthetic sample data on first request and enables the audit tamper demo. `0`: disables both.    |

No secrets live in the repo. `.env.example` lists the variables with empty values.

## Deploy (Vercel + Neon)

1. **Neon**: create a project and two roles, `ledgerline_owner` (migrations) and
   `ledgerline_app` (runtime). Set passwords in the Neon console.
2. **Migrate** as the owner, from a trusted machine:
   `DATABASE_URL=<owner url> npx drizzle-kit migrate`
   This creates the tables, the deferred balance triggers and the append-only triggers.
3. **Grants**: run `docs/db-roles.sql` as the owner. The app role then has no UPDATE/DELETE/
   TRUNCATE on `journal_entries`, `journal_lines`, `audit_events`, and the demo tamper function
   is dropped. (A public demo that wants the tamper toggle keeps `DEMO_MODE=1` on a separate,
   disposable database only.)
4. **Vercel**: import the repo, set `DATABASE_URL` (app role) and `DEMO_MODE`, deploy.
   Include `fixtures/sample/**` in the function bundle if `DEMO_MODE=1` (sample loader reads it).
5. **Smoke check**: `/` loads, `/ledger` shows "Difference: $0.00 — balanced", `/audit`
   "Verify chain" says intact. Run `npm run e2e` against the preview URL with
   `PLAYWRIGHT_BASE_URL=<url>` if you want the full suite.

## Rollback

- **App**: Vercel → Deployments → promote the previous deployment. Instant, no data change.
- **Data**: the ledger is append-only by design. Never "fix" data with UPDATE/DELETE. A wrong
  posting is corrected with a reversing entry (the app's resolve actions do this). If a bad
  import must be undone, post reversing entries for its postings; the original rows stay as
  evidence.
- **Schema**: migrations are forward-only. Roll back a bad migration with a new migration. Neon
  branches give a point-in-time copy for investigation (`neon branches create --parent <ts>`).

## Rotate keys

- **Neon password** (the only secret): Neon console → Roles → `ledgerline_app` → reset
  password → update `DATABASE_URL` in Vercel → redeploy. Old connections drop; the app
  reconnects on the next request.
- After rotation, run the smoke check above.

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

## Monitoring (to add when deployed)

Sentry for server errors, an uptime check on `/`, and a scheduled job that runs the audit
verifier and exports the head (seq + hash) to storage outside the database, so a full rewrite
of the chain would also be detectable.
