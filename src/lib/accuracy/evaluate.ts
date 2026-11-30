/**
 * Accuracy against ground truth (SPEC A4). [lead]
 *
 * Definitions (all counts are over the synthetic dataset in fixtures/):
 *  - auto-match precision = correct auto links / all auto links. An auto link is a row in
 *    `matches` whose method is not manual; "correct" means the same (bank ref, trace) or
 *    (trace, CLP index, charge claim id) appears in groundTruth.links.
 *  - auto-match recall    = correct auto links / all true links in groundTruth.links.
 *  - exception recall     = expected exceptions found / expected exceptions, where "found"
 *    means an exception of the expected TYPE whose refs carry the expected bank ref / trace /
 *    claim id.
 *  - per error type       = an injected error passes when its expected outcome holds:
 *    'match' → every true link of that error was auto-matched and no exception points at it;
 *    'exception' → the expected exception exists (and, for ties, nothing was auto-picked);
 *    'idempotent' → re-importing the file reports already_imported and changes no row.
 *  - unexpected exceptions = exceptions not explained by any injected error (false alarms).
 */
import { eq, sql } from 'drizzle-orm';
import { bankLines, charges, exceptions, matches, remitClaims, remits } from '@/lib/db/schema';
import { type Db, rowsOf } from '@/lib/db/types';

export interface GroundTruth {
  links: {
    depositRemit: { bankRef: string; trace: string }[];
    remitClaimCharge: { trace: string; clpIndex: number; remitClaimId: string; chargeClaimId: string }[];
  };
  errors: { id: string; type: string; expected: Record<string, unknown> & { outcome: string } }[];
  expectedExceptions: { type: string; ref: Record<string, string>; errorId: string }[];
}

export interface TypeResult {
  instances: number;
  passed: number;
  failedIds: string[];
}

export interface AccuracyReport {
  autoMatch: {
    predicted: number;
    correct: number;
    truth: number;
    precision: number;
    recall: number;
    depositRemit: { predicted: number; correct: number; truth: number };
    remitClaimCharge: { predicted: number; correct: number; truth: number };
    wrong: string[];
  };
  exceptions: { expected: number; found: number; recall: number; raised: number; unexpected: string[] };
  perType: Record<string, TypeResult>;
}

const ratio = (a: number, b: number) => (b === 0 ? 1 : a / b);

export async function evaluate(
  db: Db,
  gt: GroundTruth,
  idempotency: (fileName: string) => Promise<boolean>,
): Promise<AccuracyReport> {
  // ---- predicted links ----------------------------------------------------------------------
  const dr = await db
    .select({ bankRef: bankLines.bankRef, trace: remits.traceNo, method: matches.method })
    .from(matches)
    .innerJoin(bankLines, eq(bankLines.id, matches.leftId))
    .innerJoin(remits, eq(remits.id, matches.rightId))
    .where(eq(matches.kind, 'deposit_remit'));
  const rc = await db
    .select({
      trace: remits.traceNo,
      clpIndex: remitClaims.clpIndex,
      claimId: charges.claimId,
      method: matches.method,
    })
    .from(matches)
    .innerJoin(remitClaims, eq(remitClaims.id, matches.leftId))
    .innerJoin(remits, eq(remits.id, remitClaims.remitId))
    .innerJoin(charges, eq(charges.id, matches.rightId))
    .where(eq(matches.kind, 'remit_claim_charge'));

  const drKey = (b: string, t: string) => `${b}>${t}`;
  const rcKey = (t: string, i: number, c: string) => `${t}#${i}>${c}`;
  const trueDr = new Set(gt.links.depositRemit.map((l) => drKey(l.bankRef, l.trace)));
  const trueRc = new Set(gt.links.remitClaimCharge.map((l) => rcKey(l.trace, l.clpIndex, l.chargeClaimId)));
  const predDr = new Set(
    dr.filter((m) => !m.method.startsWith('manual')).map((m) => drKey(m.bankRef, m.trace)),
  );
  const predRc = new Set(
    rc.filter((m) => !m.method.startsWith('manual')).map((m) => rcKey(m.trace, m.clpIndex, m.claimId)),
  );
  const wrong = [...[...predDr].filter((k) => !trueDr.has(k)), ...[...predRc].filter((k) => !trueRc.has(k))];
  const correctDr = [...predDr].filter((k) => trueDr.has(k)).length;
  const correctRc = [...predRc].filter((k) => trueRc.has(k)).length;
  const predicted = predDr.size + predRc.size;
  const correct = correctDr + correctRc;
  const truth = trueDr.size + trueRc.size;

  // ---- exceptions -----------------------------------------------------------------------------
  const exRows = await db
    .select({ id: exceptions.id, type: exceptions.type, refs: exceptions.refs })
    .from(exceptions);
  const exList = exRows.map((e) => ({ ...e, refs: e.refs as Record<string, unknown> }));
  const refMatches = (refs: Record<string, unknown>, want: Record<string, unknown>) =>
    Object.entries(want).every(([k, v]) => {
      if (typeof v !== 'string') return true;
      if (k === 'claimId') return refs.claimId === v || refs.refClaimId === v;
      return refs[k] === v;
    });
  const findEx = (type: string, ref: Record<string, unknown>) =>
    exList.filter((e) => e.type === type && refMatches(e.refs, ref));
  const explained = new Set<string>();
  let found = 0;
  for (const want of gt.expectedExceptions) {
    const hit = findEx(want.type, want.ref);
    if (hit.length) found++;
    hit.forEach((h) => explained.add(h.id));
  }
  // allowed-but-not-required exceptions (ERAs of an ambiguous tie)
  for (const e of gt.errors) {
    for (const t of (e.expected.allowUnmatchedRemit as string[] | undefined) ?? [])
      findEx('UNMATCHED_REMIT', { trace: t }).forEach((h) => explained.add(h.id));
  }
  const unexpected = exList
    .filter((e) => !explained.has(e.id))
    .map((e) => `${e.type} ${JSON.stringify(e.refs)}`);

  // ---- per error type -------------------------------------------------------------------------
  const anyExFor = (pred: (r: Record<string, unknown>) => boolean) => exList.some((e) => pred(e.refs));
  const perType: Record<string, TypeResult> = {};
  for (const err of gt.errors) {
    const x = err.expected;
    let ok: boolean;
    if (x.outcome === 'idempotent') {
      ok = await idempotency(String(x.fileName));
    } else if (x.outcome === 'exception') {
      const ref: Record<string, unknown> = {};
      for (const k of ['bankRef', 'trace', 'claimId']) if (typeof x[k] === 'string') ref[k] = x[k];
      ok = findEx(String(x.exceptionType), ref).length > 0;
      if (ok && x.exceptionType === 'AMBIGUOUS_MATCH' && typeof x.bankRef === 'string')
        ok = !dr.some((m) => m.bankRef === x.bankRef); // never auto-picked
    } else {
      // outcome 'match': every true link belonging to this error is auto-matched, no exception on it
      const want: string[] = [];
      const bankRefs =
        (x.bankRefs as string[] | undefined) ?? (typeof x.bankRef === 'string' ? [x.bankRef] : []);
      const traces = (x.traces as string[] | undefined) ?? (typeof x.trace === 'string' ? [x.trace] : []);
      if (bankRefs.length && traces.length)
        for (const b of bankRefs) for (const t of traces) want.push(drKey(b, t));
      const claimTraces = [x.originalTrace, x.reversalTrace, ...(bankRefs.length ? [] : traces)].filter(
        (t): t is string => typeof t === 'string',
      );
      if (typeof x.claimId === 'string')
        for (const l of gt.links.remitClaimCharge)
          if (l.chargeClaimId === x.claimId && claimTraces.includes(l.trace))
            want.push(rcKey(l.trace, l.clpIndex, l.chargeClaimId));
      ok =
        want.length > 0 &&
        want.every((k) => predDr.has(k) || predRc.has(k)) &&
        !anyExFor(
          (r) =>
            (typeof r.bankRef === 'string' && bankRefs.includes(r.bankRef)) ||
            (typeof x.remitClaimId === 'string' && r.claimId === x.remitClaimId),
        );
    }
    const t = (perType[err.type] ??= { instances: 0, passed: 0, failedIds: [] });
    t.instances++;
    if (ok) t.passed++;
    else t.failedIds.push(err.id);
  }

  return {
    autoMatch: {
      predicted,
      correct,
      truth,
      precision: ratio(correct, predicted),
      recall: ratio(correct, truth),
      depositRemit: { predicted: predDr.size, correct: correctDr, truth: trueDr.size },
      remitClaimCharge: { predicted: predRc.size, correct: correctRc, truth: trueRc.size },
      wrong: wrong.slice(0, 50),
    },
    exceptions: {
      expected: gt.expectedExceptions.length,
      found,
      recall: ratio(found, gt.expectedExceptions.length),
      raised: exList.length,
      unexpected: unexpected.slice(0, 50),
    },
    perType,
  };
}

/** Row counts of every source/ledger table: used to prove re-import changes nothing. */
export async function tableCounts(db: Db): Promise<Record<string, number>> {
  const tables = [
    'import_files',
    'bank_lines',
    'remits',
    'remit_claims',
    'remit_adjustments',
    'remit_plb',
    'charges',
    'quarantine',
    'journal_entries',
    'journal_lines',
    'matches',
    'exceptions',
    'audit_events',
  ];
  const out: Record<string, number> = {};
  for (const t of tables) {
    const [r] = rowsOf<{ n: number }>(await db.execute(sql.raw(`select count(*)::int as n from ${t}`)));
    out[t] = r?.n ?? 0;
  }
  return out;
}
