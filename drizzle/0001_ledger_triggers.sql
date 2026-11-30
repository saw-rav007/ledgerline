-- Ledger + audit DB invariants. [lead]
-- A1: every journal entry balances and has >= 2 lines, checked at COMMIT by deferred
--     constraint triggers (so an entry's lines can be inserted in several statements).
-- A2: journal_entries, journal_lines and audit_events are append-only.
--     On Neon the app role additionally has no UPDATE/DELETE/TRUNCATE grants (docs/db-roles.sql).

CREATE OR REPLACE FUNCTION ledger_forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- The only exception: the DEMO_MODE tamper function, which sets this flag for one
  -- statement on audit_events so the UI can show the verifier catching a break.
  IF TG_TABLE_NAME = 'audit_events' AND TG_OP = 'UPDATE'
     AND current_setting('ledgerline.tamper_demo', true) = 'on' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ledgerline: % is append-only (% rejected); post a reversing entry instead', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entries_append_only BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER journal_entries_no_truncate BEFORE TRUNCATE ON journal_entries
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER journal_lines_append_only BEFORE UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION ledger_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER journal_lines_no_truncate BEFORE TRUNCATE ON journal_lines
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION ledger_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_forbid_mutation();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ledger_check_entry_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  eid uuid;
  d bigint;
  c bigint;
  n int;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN eid := NEW.id; ELSE eid := NEW.entry_id; END IF;
  SELECT coalesce(sum(debit_cents), 0), coalesce(sum(credit_cents), 0), count(*)
    INTO d, c, n FROM journal_lines WHERE entry_id = eid;
  IF n < 2 THEN
    RAISE EXCEPTION 'ledgerline: journal entry % has % line(s); at least 2 required', eid, n
      USING ERRCODE = '23514';
  END IF;
  IF d <> c THEN
    RAISE EXCEPTION 'ledgerline: journal entry % is unbalanced (debits % <> credits %)', eid, d, c
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_balanced AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_check_entry_balanced();
--> statement-breakpoint
-- Guards lines appended later to an already-committed entry.
CREATE CONSTRAINT TRIGGER journal_lines_balanced AFTER INSERT ON journal_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_check_entry_balanced();
--> statement-breakpoint
-- DEMO_MODE only: privileged tamper used by the /audit "tamper" toggle. It edits one
-- audit payload WITHOUT re-hashing, which the verifier must catch.
CREATE OR REPLACE FUNCTION demo_tamper_audit_event(p_seq bigint, p_payload jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  PERFORM set_config('ledgerline.tamper_demo', 'on', true);
  UPDATE audit_events SET payload = p_payload WHERE seq = p_seq;
  PERFORM set_config('ledgerline.tamper_demo', 'off', true);
END;
$$;
