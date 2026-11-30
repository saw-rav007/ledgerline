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

| Metric                      | Result                                                                                                 | How measured                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Auto-match precision        | 100% (4,133 of 4,133 automatic links correct; recall also 100%)                                        | automatic links present in ground truth / all automatic links |
| Exception recall            | 100% (41 of 41 expected exceptions raised; 0 unexplained; all 16 injected error types pass)            | expected exceptions found with right type and reference       |
| Audit tamper cases detected | 220 of 220                                                                                             | 20 randomised cases × 11 tamper kinds                         |
| Trial balance               | 0 cents; re-import and re-reconcile changed 0 rows                                                     | Σ debits − Σ credits after reconcile                          |
| Reconcile time              | 3.89 s median (7.48 s including importing all 122 files); dashboard p95 49.7 ms                        | median of 3 runs, in-memory PGlite, this laptop               |
| Lighthouse mobile           | performance 98, accessibility 100, best practices 96 (worst of 4 pages; LCP 2.02 s, TBT 113 ms, CLS 0) | Lighthouse 12.6.0, median of 5, worst page                    |

Tests: 315 unit/integration (94.1% line coverage) and 14 Playwright e2e (axe: 0 violations on
all nine pages), 0 failing. `npm audit --omit=dev`: 0 high/critical. All seven security headers present.

## What this does and does not show

- LCP measured 2.02 s, marginally over the 2.0 s budget in the showcase conventions. Not tuned further.
- An earlier proof run on the same code, taken while other jobs saturated the CPU, scored
  Lighthouse performance 84 and dashboard p95 302 ms. The A/R aging query was the cause and was
  fixed by running `ANALYZE` after reconcile (PGlite has no autovacuum) and by 25-row pages.
  Numbers vary with machine load; the committed proof is one run on a shared laptop.

- Ground truth comes from the same generator family as the data, so 100% means "correct on
  these injected error types", not on any real clinic. The 835 parser covers a documented subset.
- Timings are from a shared 16 GB laptop under load, with an embedded Postgres (PGlite).
  Production Neon latency is untested.
- A hash chain cannot by itself detect a full rewrite or a dropped tail. The verifier accepts an
  external anchor for that; the demo does not run one.
- One demo user, no auth, no PHI, single currency.
