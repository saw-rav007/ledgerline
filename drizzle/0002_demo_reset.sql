-- DEMO_MODE only: nightly reset of the disposable public demo database. [lead]
-- demo_reset() truncates every table inside the CALLER's transaction; the app then reseeds in the
-- same transaction, so the database never shows an empty or half-seeded ledger and any failure
-- rolls back to the previous data. It is the only way to TRUNCATE the append-only tables, and it
-- must not exist in production: docs/db-roles.sql drops it.
CREATE OR REPLACE FUNCTION ledger_forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'audit_events' AND TG_OP = 'UPDATE'
     AND current_setting('ledgerline.tamper_demo', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'TRUNCATE' AND current_setting('ledgerline.demo_reset', true) = 'on' THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'ledgerline: % is append-only (% rejected); post a reversing entry instead', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION demo_reset() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  PERFORM set_config('ledgerline.demo_reset', 'on', true);
  TRUNCATE journal_lines, journal_entries, audit_events, matches, exceptions, remit_adjustments,
    remit_plb, remit_claims, remits, bank_lines, charges, quarantine, import_files, accounts
    RESTART IDENTITY CASCADE;
  PERFORM set_config('ledgerline.demo_reset', 'off', true);
END;
$$;
