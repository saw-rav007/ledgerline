# Ledgerline: ARCHITECTURE

Read `../CONVENTIONS.md` and `SPEC.md` first. `[lead]` = the session writes it itself;
`[codex]` = delegate to Codex, then review.

## Shape

```
src/lib/money.ts          Cents type (branded bigint→number-safe), parse/format, no floats   [lead]
src/lib/db/               schema, migrations, triggers (SQL), driver switch, seed
src/lib/ingest/           parsers (bank CSV, 835-lite, charges CSV) → staging rows (zod)
src/lib/ledger/           posting rules, journal writer, trial balance                    [lead]
src/lib/match/            matching engine: deposit↔ERA, ERA claim↔charge, scoring
src/lib/exceptions/       detectors + resolve actions (each resolve = journal entries + audit)
src/lib/audit/            hash chain writer + verifier                                     [lead]
scripts/seed/             synthetic generator with error injection + ground truth
scripts/accuracy.mjs      compares engine output to ground truth → metrics
```

## Data model (Postgres via Drizzle; all money `bigint` cents; uuid ids)

Sources and staging:

- `import_files(id, source, file_sha256 UNIQUE, filename, imported_at, rows_total, rows_ok, rows_quarantined)`
- `bank_lines(id, file_id, line_sha256 UNIQUE, posted_on, amount_cents, trace_no, bank_ref, raw)`
- `remits(id, file_id, trace_no, payer_id, paid_total_cents, paid_on)`; `remit_claims(id, remit_id, claim_id, status_code, billed_cents, paid_cents, patient_resp_cents)`; `remit_adjustments(id, remit_claim_id, group_code, reason_code, amount_cents)`; `remit_plb(id, remit_id, reason, amount_cents, ref_claim_id)`
- `charges(id, file_id, line_sha256 UNIQUE, claim_id UNIQUE, patient_token, dos, cpt, billed_cents, payer_id)`
- `quarantine(id, file_id, line_no, reason, raw)`

Ledger [lead]:

- `accounts(id, code UNIQUE, name, type: asset|liability|revenue|contra_revenue|expense)`:
  `1000 Bank`, `1100 Payer clearing:<payer>`, `1200 A/R:<payer>`, `1300 Patient A/R`,
  `1900 Suspense`, `4000 Revenue`, `4100 Contractual adjustments`, `4200 Denials`,
  `2100 Recoupments payable`.
- `journal_entries(id, seq bigserial, occurred_on, kind, source_ref, idempotency_key UNIQUE, memo, created_at)`
- `journal_lines(id, entry_id, account_id, debit_cents, credit_cents, CHECK (one side zero, both ≥ 0))`
- **DB invariants**: deferred constraint trigger: per entry Σdebit = Σcredit at commit;
  `BEFORE UPDATE OR DELETE` trigger on both tables raises; app role has no UPDATE/DELETE grants
  (documented for Neon; PGlite uses the trigger).

Matching and exceptions:

- `matches(id, kind: deposit_remit|remit_claim_charge, left_id, right_id, score, method, created_at)`
- `exceptions(id, type, status: open|resolved|ignored, amount_cents, refs jsonb, suggestion jsonb, resolved_by_entry)`
- `audit_events(seq bigserial, at, actor, action, payload jsonb, prev_hash bytea, hash bytea)`

## Posting rules (`src/lib/ledger/rules.ts`) [lead]

- Charge imported → Dr A/R:payer / Cr Revenue (billed).
- ERA claim paid → Dr Payer clearing / Cr A/R:payer (paid); CO adjustments → Dr Contractual / Cr A/R;
  PR → Dr Patient A/R / Cr A/R:payer; denial (paid 0, CO) → Dr Denials / Cr A/R.
- Reversal (status 22) → exact reversing entry of the prior posting, then new posting.
- PLB recoupment → Dr A/R:payer (reopen) / Cr Payer clearing.
- Bank deposit matched to ERA(s) → Dr Bank / Cr Payer clearing (sum). Unmatched → Dr Bank / Cr Suspense
  - exception. Every entry has an `idempotency_key` derived from source hashes, so replays no-op.

## Matching engine (`src/lib/match/`)

1. Deposit↔ERA: exact trace number → match; else amount+date window (±3 business days) with
   **subset-sum** for lump deposits (bounded: ≤ 6 ERAs, same payer) and split detection (Σ
   deposits = ERA); ties → exception with ranked suggestions (never auto-pick a tie).
2. ERA claim↔charge: claim id exact; fallback patient token + DOS + CPT; unknown → exception.
3. Scores are explainable (`method` + components) and shown in the UI.
   Exception types: `UNMATCHED_DEPOSIT`, `UNMATCHED_REMIT`, `AMOUNT_MISMATCH`, `UNKNOWN_CLAIM`,
   `DUPLICATE_PAYMENT`, `RECOUPMENT`, `AMBIGUOUS_MATCH`.

## Audit chain (`src/lib/audit/`) [lead]

`hash = SHA-256(prev_hash || canonical_json({seq, at, actor, action, payload}))`, canonical JSON =
sorted keys, no whitespace, numbers as integers (money already cents). Genesis prev_hash = 32 zero
bytes. Writer appends inside the same transaction as the business change. Verifier streams by
`seq` and reports first broken seq and kind (modified / missing / reordered / inserted). Demo
tamper toggle (DEMO_MODE only) edits one payload via a privileged SQL function that disables the
trigger for that statement, then verify shows the break.

## Seed generator (`scripts/seed/`)

Fixed RNG seed; config: clinics 3, payers 3, days 60, ~5k claims, error rates per type. Writes
the three source files to `fixtures/sample/` and `fixtures/ground-truth.json` (true links and the
injected error list with ids). `scripts/accuracy.mjs` runs import → reconcile on a fresh PGlite
and computes the SPEC metrics per error type.

## Performance notes

Bulk insert via multi-row inserts in transactions; indexes on trace_no, claim_id, (payer_id, paid_on),
(amount_cents, posted_on); matching done in SQL where possible (set-based), subset-sum in TS on
small candidate sets. Dashboard queries are aggregate views; Server Components, no client fetch
waterfalls; tables virtualised beyond 200 rows.

## Build slices (commit after each)

1. [codex] Scaffold per CONVENTIONS (port 3102), db switch, empty pages, eslint rule banning `parseFloat`/`Number(` in `src/lib/{money,ledger,match,ingest}` (custom no-restricted-syntax).
2. [lead] `money.ts` + tests (property tests with fast-check: parse/format round-trip, no float paths).
3. [codex] Schema + migrations for sources/staging/matching; [lead] ledger tables + SQL triggers + grants doc, with tests that UPDATE/DELETE fail and unbalanced commits fail.
4. [codex] Seed generator + ground truth (from the error list above); fixtures committed.
5. [codex] Parsers (bank CSV, 835-lite, charges) with zod, quarantine, file/line hashing; idempotency tests.
6. [lead] Posting rules + journal writer + trial balance + audit chain writer/verifier with randomised tamper tests (≥ 200 cases).
7. [codex+lead] Matching engine (Codex: candidate queries and plumbing; lead: subset-sum, tie policy, scoring) + exception detectors + resolve actions.
8. [codex] UI pages (dashboard, imports, lists/details, exceptions, ledger, audit) from the SPEC table; lead reviews accessibility and perf.
9. [codex] `accuracy.mjs`, `proof.mjs`, Playwright e2e (import twice = no change; resolve an exception; verify chain; tamper demo), axe.
10. [lead] README/RUNBOOK/CASE_STUDY, honesty pass, final proof.

## Decision log

- 2026-11-30: integer cents end to end; DB-enforced balance and immutability (coordinator).
- 2026-11-30 (lead, detail refinements within the fixed architecture; no module/data-model/
  invariant/API/posting-model change):
  - Production driver is `drizzle-orm/neon-serverless` (WebSocket `Pool`), not `neon-http`:
    the deferred balance trigger needs interactive transactions, which neon-http lacks.
  - `audit_events.seq` is a plain `bigint` primary key assigned by the writer under a
    transaction-scoped advisory lock (gapless), instead of `bigserial` (sequences leave gaps on
    rollback, which would look like deleted events).
  - Verifier also accepts an external anchor (head seq + hash). Without one, no hash chain can
    detect a full suffix rewrite or a dropped tail; tests cover both with and without anchors.
  - `matches.score` is integer basis points (0..10000) with a `components` jsonb, so scores
    are exact and explainable. Matches are sticky across runs; exception ids are derived from a
    stable key (idempotent re-detection).
  - The DEMO tamper uses a transaction-local GUC honoured only by the audit trigger for UPDATE,
    set inside a SECURITY DEFINER function; on Neon the app role has no UPDATE/DELETE grants
    at all (docs/db-roles.sql), so the bypass is unreachable there.
  - Lists paginate at 100 rows server-side instead of client virtualisation (no table renders
    > 200 rows; zero client JS for tables).
  - `remits.trace_no` is UNIQUE: an ERA re-sent inside a different file is a duplicate.
