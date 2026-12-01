-- PUBLIC DEMO database only (disposable). Same grants as docs/db-roles.sql but KEEPS demo_reset() and
-- demo_tamper_audit_event(), which the nightly reset and the /audit tamper demo need.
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
