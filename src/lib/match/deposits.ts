/**
 * Deposit ↔ ERA matching. Pure: takes candidate rows, returns matches + exception drafts. [lead]
 *
 * 1. Trace number (EFT TRN02 in the bank description) is authoritative:
 *    - one deposit, amount = ERA total            → match   (trace_exact)
 *    - several deposits, Σ = ERA total            → match all (trace_split)
 *    - several deposits each = ERA total          → earliest matches; the rest DUPLICATE_PAYMENT
 *    - amounts disagree                           → AMOUNT_MISMATCH (no auto-match)
 *    - trace with no ERA                          → UNMATCHED_DEPOSIT
 * 2. Deposits without a trace: same payer, ERA dated within ±3 business days, exact amount via
 *    bounded subset-sum (≤ 6 ERAs). Exactly one solution → match (amount_date / subset_sum).
 *    More than one solution is a tie: AMBIGUOUS_MATCH with ranked suggestions. We never
 *    auto-pick a tie, whatever the scores say. No solution → UNMATCHED_DEPOSIT.
 * 3. ERAs left without a deposit → UNMATCHED_REMIT.
 *
 * Scores are integer basis points (0..10000) with their components, so the UI can explain them.
 */
import { type Cents, cents } from '@/lib/money';
import { businessDaysBetween } from './dates';
import { findSubsets } from './subset-sum';
import type { ExceptionDraft, MatchDraft } from './types';

export interface DepositCand {
  id: string;
  bankRef: string;
  postedOn: string;
  amountCents: Cents;
  traceNo: string | null;
  payerId: string | null;
}

export interface RemitCand {
  id: string;
  traceNo: string;
  payerId: string;
  paidOn: string;
  totalCents: Cents;
}

export interface DepositMatchOptions {
  windowBusinessDays: number;
  maxSubset: number;
}

export const DEFAULT_DEPOSIT_OPTIONS: DepositMatchOptions = { windowBusinessDays: 3, maxSubset: 6 };

export interface DepositMatchResult {
  matches: MatchDraft[];
  exceptions: ExceptionDraft[];
  /** deposit id → payer id of the ERA(s) it settled */
  depositPayer: Map<string, string>;
}

const byDateRef = (a: DepositCand, b: DepositCand) =>
  a.postedOn.localeCompare(b.postedOn) || a.bankRef.localeCompare(b.bankRef);

export function scoreSubset(
  dep: DepositCand,
  set: RemitCand[],
): { score: number; components: Record<string, number> } {
  const deltas = set.map((r) => Math.abs(businessDaysBetween(r.paidOn, dep.postedOn)));
  const maxDelta = Math.max(...deltas);
  const base = set.length === 1 ? 9500 : 9000;
  const score = Math.max(5000, base - 300 * maxDelta - 100 * Math.max(0, set.length - 2));
  return {
    score,
    components: { amountExact: 1, eras: set.length, maxDateDeltaBusinessDays: maxDelta, samePayer: 1 },
  };
}

/**
 * Matches already made in earlier runs are sticky: pass the remits they settled (and the traces
 * already seen on matched deposits) so a later run never re-opens or steals them. `deposits`
 * should then contain only deposits without a match.
 */
export interface SettledState {
  remitIds: Set<string>;
  /** trace → bank ref of the deposit that already settled it */
  depositByTrace: Map<string, string>;
}

export function matchDeposits(
  deposits: DepositCand[],
  remits: RemitCand[],
  opts: DepositMatchOptions = DEFAULT_DEPOSIT_OPTIONS,
  settled: SettledState = { remitIds: new Set(), depositByTrace: new Map() },
): DepositMatchResult {
  const matches: MatchDraft[] = [];
  const exceptions: ExceptionDraft[] = [];
  const depositPayer = new Map<string, string>();
  const remitByTrace = new Map(remits.map((r) => [r.traceNo, r]));
  const used = new Set<string>(settled.remitIds); // remit ids settled or claimed by an exception

  const link = (
    d: DepositCand,
    r: RemitCand,
    score: number,
    method: string,
    components: Record<string, number>,
  ) => {
    matches.push({ kind: 'deposit_remit', leftId: d.id, rightId: r.id, score, method, components });
    depositPayer.set(d.id, r.payerId);
    used.add(r.id);
  };
  const depRefs = (d: DepositCand) => ({ depositId: d.id, bankRef: d.bankRef, postedOn: d.postedOn });
  const remitRef = (r: RemitCand) => ({
    remitId: r.id,
    trace: r.traceNo,
    totalCents: r.totalCents,
    paidOn: r.paidOn,
  });

  // ---- 1. by trace ------------------------------------------------------------------------
  const byTrace = new Map<string, DepositCand[]>();
  const untraced: DepositCand[] = [];
  for (const d of deposits) {
    if (d.traceNo) {
      const g = byTrace.get(d.traceNo) ?? [];
      g.push(d);
      byTrace.set(d.traceNo, g);
    } else untraced.push(d);
  }
  const tracesOnDeposits = new Set([...byTrace.keys(), ...settled.depositByTrace.keys()]);

  for (const [trace, group] of [...byTrace.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    group.sort(byDateRef);
    const r = remitByTrace.get(trace);
    if (!r) {
      for (const d of group)
        exceptions.push({
          type: 'UNMATCHED_DEPOSIT',
          key: `UNMATCHED_DEPOSIT:${d.bankRef}`,
          amountCents: d.amountCents,
          refs: { ...depRefs(d), trace, reason: 'trace matches no ERA (ERA not received yet?)' },
          suggestion: [],
        });
      continue;
    }
    const total = r.totalCents;
    if (settled.remitIds.has(r.id)) {
      // ERA already settled in an earlier run: an equal deposit is a second payment
      for (const d of group)
        exceptions.push(
          d.amountCents === total
            ? {
                type: 'DUPLICATE_PAYMENT',
                key: `DUPLICATE_PAYMENT:${d.bankRef}`,
                amountCents: d.amountCents,
                refs: {
                  ...depRefs(d),
                  originalBankRef: settled.depositByTrace.get(trace) ?? null,
                  ...remitRef(r),
                },
                suggestion: [{ action: 'refund_payable', label: 'Record refund owed to payer', score: 9000 }],
              }
            : {
                type: 'AMOUNT_MISMATCH',
                key: `AMOUNT_MISMATCH:${d.bankRef}`,
                amountCents: d.amountCents,
                refs: {
                  ...depRefs(d),
                  depositCents: d.amountCents,
                  ...remitRef(r),
                  reason: 'ERA already settled by another deposit',
                },
                suggestion: [],
              },
        );
      continue;
    }
    const sumDeps = group.reduce((s, d) => s + d.amountCents, 0);
    const delta = (d: DepositCand) => Math.abs(businessDaysBetween(r.paidOn, d.postedOn));
    if (group.length === 1 && group[0]!.amountCents === total) {
      const d = group[0]!;
      link(d, r, 10000, 'trace_exact', { trace: 1, amountExact: 1, dateDeltaBusinessDays: delta(d) });
      continue;
    }
    if (group.length > 1 && sumDeps === total) {
      for (const d of group)
        link(d, r, 9800, 'trace_split', {
          trace: 1,
          splitParts: group.length,
          sumExact: 1,
          dateDeltaBusinessDays: delta(d),
        });
      continue;
    }
    const exact = group.filter((d) => d.amountCents === total);
    if (exact.length > 0) {
      const [first, ...dups] = exact;
      link(first!, r, 10000, 'trace_exact', {
        trace: 1,
        amountExact: 1,
        dateDeltaBusinessDays: delta(first!),
      });
      for (const d of dups)
        exceptions.push({
          type: 'DUPLICATE_PAYMENT',
          key: `DUPLICATE_PAYMENT:${d.bankRef}`,
          amountCents: d.amountCents,
          refs: { ...depRefs(d), originalBankRef: first!.bankRef, ...remitRef(r) },
          suggestion: [{ action: 'refund_payable', label: 'Record refund owed to payer', score: 9000 }],
        });
      for (const d of group.filter((g) => g.amountCents !== total))
        exceptions.push({
          type: 'AMOUNT_MISMATCH',
          key: `AMOUNT_MISMATCH:${d.bankRef}`,
          amountCents: cents(Math.abs(total - d.amountCents)),
          refs: {
            ...depRefs(d),
            depositCents: d.amountCents,
            ...remitRef(r),
            differenceCents: cents(total - d.amountCents),
          },
          suggestion: [{ action: 'accept_for_remit', remitId: r.id, trace, score: 7000 }],
        });
      continue;
    }
    // amounts disagree: never auto-match, show the difference
    used.add(r.id);
    for (const d of group)
      exceptions.push({
        type: 'AMOUNT_MISMATCH',
        key: `AMOUNT_MISMATCH:${d.bankRef}`,
        amountCents: cents(Math.abs(total - sumDeps)),
        refs: {
          ...depRefs(d),
          depositCents: d.amountCents,
          ...remitRef(r),
          differenceCents: cents(total - sumDeps),
          depositsWithTrace: group.length,
        },
        suggestion: [{ action: 'accept_for_remit', remitId: r.id, trace, score: 7000 }],
      });
  }

  // ---- 2. untraced: amount + date window + subset-sum ------------------------------------
  const pool = remits.filter((r) => !tracesOnDeposits.has(r.traceNo));
  for (const d of untraced.sort(byDateRef)) {
    const cands = pool.filter(
      (r) =>
        !used.has(r.id) &&
        (d.payerId === null || r.payerId === d.payerId) &&
        Math.abs(businessDaysBetween(r.paidOn, d.postedOn)) <= opts.windowBusinessDays,
    );
    // subsets must be single-payer; search per payer
    const payers = [...new Set(cands.map((c) => c.payerId))].sort();
    const solutions: RemitCand[][] = [];
    let exhausted = false;
    for (const p of payers) {
      const res = findSubsets(
        cands.filter((c) => c.payerId === p).map((c) => ({ ...c, amount: c.totalCents })),
        d.amountCents,
        opts.maxSubset,
      );
      solutions.push(...res.solutions);
      exhausted ||= res.exhausted;
    }
    const ranked = solutions
      .map((set) => ({ set, ...scoreSubset(d, set) }))
      .sort((a, b) => b.score - a.score || a.set.length - b.set.length);

    if (ranked.length === 1 && !exhausted) {
      const { set, score, components } = ranked[0]!;
      for (const r of set) link(d, r, score, set.length === 1 ? 'amount_date' : 'subset_sum', components);
      continue;
    }
    if (ranked.length > 1 || exhausted) {
      exceptions.push({
        type: 'AMBIGUOUS_MATCH',
        key: `AMBIGUOUS_MATCH:${d.bankRef}`,
        amountCents: d.amountCents,
        refs: { ...depRefs(d), solutions: ranked.length, searchExhausted: exhausted },
        suggestion: ranked.slice(0, 5).map((s, i) => ({
          rank: i + 1,
          action: 'match_remits',
          remitIds: s.set.map((r) => r.id),
          traces: s.set.map((r) => r.traceNo),
          score: s.score,
          components: s.components,
        })),
      });
      continue;
    }
    // nothing sums exactly: suggest the closest single ERAs in the window
    const near = cands
      .map((r) => ({ r, diff: Math.abs(r.totalCents - d.amountCents) }))
      .sort((a, b) => a.diff - b.diff)
      .slice(0, 3);
    exceptions.push({
      type: 'UNMATCHED_DEPOSIT',
      key: `UNMATCHED_DEPOSIT:${d.bankRef}`,
      amountCents: d.amountCents,
      refs: { ...depRefs(d), reason: 'no ERA or set of ERAs sums to this deposit' },
      suggestion: near.map(({ r, diff }) => ({
        action: 'match_remits',
        remitIds: [r.id],
        traces: [r.traceNo],
        differenceCents: diff,
        score: Math.max(0, 6000 - Math.min(6000, Math.trunc(diff / 10))),
      })),
    });
  }

  // ---- 3. ERAs without a deposit --------------------------------------------------------
  for (const r of remits) {
    if (used.has(r.id)) continue;
    exceptions.push({
      type: 'UNMATCHED_REMIT',
      key: `UNMATCHED_REMIT:${r.traceNo}`,
      amountCents: r.totalCents,
      refs: { ...remitRef(r), payerId: r.payerId },
      suggestion: [],
    });
  }

  return { matches, exceptions, depositPayer };
}
