# Ledgerline: case study (concept build)

**Concept build by Shipwright Labs. Not a client project. All data is synthetic; "Maple Row
Physio" and its payers are fictional.** Numbers below come from `proof/proof.json`
(regenerate with `npm run proof`).

## Problem

Clinics are paid through three systems that disagree: bank deposits, payer remittances (835/ERA)
and the practice system's charges. Reconciling by spreadsheet hides errors in duplicates,
partial payments, reversals, lump and split deposits and recoupments. The goal of this build
was to show money software whose correctness is enforced and measured, not asserted.

## Build

- A double-entry ledger where the **database** refuses unbalanced entries and any edit or
  delete of history (deferred constraint triggers, append-only triggers, no UPDATE/DELETE grants
  for the app role on Neon). Corrections are reversing entries.
- Idempotent imports (file hash, line hash, ERA trace), integer cents end to end, a matcher that
  never auto-picks a tie, an exceptions queue where every resolve posts balanced entries and an
  audit event, and a SHA-256 hash-chained audit log with a verifier.
- A seeded generator injects 16 kinds of error (duplicates, partial pay, denials, reversals,
  lump/split deposits, recoupments, unknown claims, mismatches, late ERAs, orphan/missing
  deposits, ambiguous ties) and records ground truth.

## Proof

| Metric | Result | How measured |
|---|---|---|
| Auto-match precision | _fill from proof.json_ | automatic links present in ground truth / all automatic links |
| Exception recall | _fill from proof.json_ | expected exceptions found with right type and reference |
| Audit tamper cases detected | _fill from proof.json_ | 20 randomised cases × 11 tamper kinds |
| Trial balance | _fill from proof.json_ | Σ debits − Σ credits after reconcile |
| Reconcile time | _fill from proof.json_ | median of 3 runs, in-memory PGlite, this laptop |
| Lighthouse mobile | _fill from proof.json_ | Lighthouse 12.6.0, median of 5, worst page |

## What this does and does not show

- Ground truth comes from the same generator family as the data, so 100% means "correct on
  these injected error types", not on any real clinic. The 835 parser covers a documented subset.
- Timings are from a shared 16 GB laptop under load, with an embedded Postgres (PGlite).
  Production Neon latency is untested.
- A hash chain cannot by itself detect a full rewrite or a dropped tail. The verifier accepts an
  external anchor for that; the demo does not run one.
- One demo user, no auth, no PHI, single currency.
