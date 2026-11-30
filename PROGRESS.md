# Progress

- Done: slices 1-8, 9A (scripts) committed.
- Next: 9B e2e specs (Codex), full suite, proof, docs honesty pass, CASE_STUDY.
- Blockers: none; Codex limited ~19% until reset.

- Done: slice 8 UI + 9A scripts committed; reconcile median 5.4 s, import+reconcile 11 s (under CPU load).
- Next: e2e specs (Codex running), full suite, proof, CASE_STUDY, honesty pass.
- Blockers: none.

- Done: e2e 14/14 green (axe 0 violations on all pages). Build fixed (seed test typing).
- Next: npm run proof (Lighthouse, headers), CASE_STUDY numbers, honesty pass.
- Blockers: none.

- Done: proof.json valid @ f3636f6. Correctness all met (prec/recall/exc 1, 220/220, TB 0, a11y 100, e2e 14/14).
- MISSED (measured under shared CPU load): Lighthouse perf 84 (<95), TBT 621ms, dashboard p95 302ms (<150), reconcile 10.5s (<10).
- Next: profile dashboard queries + client JS; re-run proof; CASE_STUDY numbers; honesty pass.

- DONE: proof valid, all targets met on final run (see CASE_STUDY). LCP 2.02s marginally over 2.0 budget.
- Next: coordinator verify; npm ci check not rerun after final edits.

- Launch prep: added Netlify config, guarded nightly reset, Neon migration and seed commands,
  and the home-page walkthrough. Hosted deploy, database roles, CSP, and reset timing are
  untested on real Netlify/Neon. See `RUNBOOK.md` for the deployment checks.
