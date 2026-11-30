-- Ledgerline on Neon: least-privilege roles. Run once as the database owner after migrating.
-- The triggers in drizzle/0001_ledger_triggers.sql already make the ledger and audit log
-- append-only; these grants are the second, independent layer (A2).
-- Replace the role names if yours differ. Passwords are set in the Neon console, never here.

-- Owner (runs migrations): ledgerline_owner. App (runtime DATABASE_URL): ledgerline_app.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ledgerline_app;
GRANT USAGE ON SCHEMA public TO ledgerline_app;

-- Append-only tables: SELECT + INSERT only.
GRANT SELECT, INSERT ON journal_entries, journal_lines, audit_events TO ledgerline_app;
REVOKE UPDATE, DELETE, TRUNCATE ON journal_entries, journal_lines, audit_events FROM ledgerline_app;

-- Source / staging tables: imports insert, nothing rewrites history.
GRANT SELECT, INSERT ON import_files, bank_lines, remits, remit_claims, remit_adjustments,
  remit_plb, charges, quarantine, accounts, matches TO ledgerline_app;

-- The exception queue is a work queue: status changes are allowed (and audited by the app).
GRANT SELECT, INSERT, UPDATE ON exceptions TO ledgerline_app;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ledgerline_app;

-- The DEMO tamper function must not exist in production.
DROP FUNCTION IF EXISTS demo_tamper_audit_event(bigint, jsonb);

-- Same for the nightly demo reset function.
DROP FUNCTION IF EXISTS demo_reset();
