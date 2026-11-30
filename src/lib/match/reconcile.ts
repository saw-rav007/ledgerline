/**
 * Reconcile: match everything that is unmatched, post every entry that is due, and sync the
 * exception queue, in ONE transaction with one audit event. Idempotent: running it twice
 * changes nothing the second time (idempotency keys + sticky matches + keyed exceptions).
 */
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { appendAudit } from '@/lib/audit/store';
import {
  bankLines,
  charges,
  journalEntries,
  matches,
  remitAdjustments,
  remitClaims,
  remitPlb,
  remits,
} from '@/lib/db/schema';
import { type Db } from '@/lib/db/types';
import { idFromKey, syncExceptions } from '@/lib/exceptions/store';
import { PAYERS } from '@/lib/ingest/payers';
import { chartOfAccounts } from '@/lib/ledger/accounts';
import { ensureAccounts, postEntries, trialBalance } from '@/lib/ledger/journal';
import {
  type EntrySpec,
  type LineSpec,
  depositKey,
  isReversal,
  postCharge,
  postDeposit,
  postPlb,
  postRemitClaim,
  postReversal,
  postSuspenseReclass,
} from '@/lib/ledger/rules';
import { type Cents, cents } from '@/lib/money';
import { type ChargeCand, type RemitClaimCand, matchClaims } from './claims';
import { DEFAULT_DEPOSIT_OPTIONS, type DepositCand, type RemitCand, matchDeposits } from './deposits';
import type { ExceptionDraft, MatchDraft } from './types';

export interface ReconcileSummary {
  ms: number;
  entriesPosted: number;
  newMatches: { depositRemit: number; remitClaimCharge: number };
  exceptionsDetected: number;
  exceptionsAutoResolved: number;
  byType: Record<string, number>;
  trialBalanceCents: Cents;
}

async function insertMatches(db: Db, drafts: MatchDraft[]): Promise<number> {
  let n = 0;
  for (let i = 0; i < drafts.length; i += 1000) {
    const res = await db
      .insert(matches)
      .values(drafts.slice(i, i + 1000))
      .onConflictDoNothing()
      .returning({ id: matches.id });
    n += res.length;
  }
  return n;
}

export async function reconcile(db: Db, opts: { actor?: string } = {}): Promise<ReconcileSummary> {
  const t0 = performance.now();
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db;
    await ensureAccounts(tx, chartOfAccounts(PAYERS));
    const specs: EntrySpec[] = [];

    // ---- charges ------------------------------------------------------------------------
    const chargeRows = await tx.select().from(charges);
    for (const c of chargeRows) {
      const s = postCharge({ ...c, billedCents: cents(c.billedCents) });
      if (s) specs.push(s);
    }

    // ---- ERA claims ↔ charges -------------------------------------------------------------
    const rcRows = await tx
      .select({
        id: remitClaims.id,
        clpIndex: remitClaims.clpIndex,
        claimId: remitClaims.claimId,
        statusCode: remitClaims.statusCode,
        paidCents: remitClaims.paidCents,
        patientToken: remitClaims.patientToken,
        dos: remitClaims.dos,
        cpt: remitClaims.cpt,
        trace: remits.traceNo,
        payerId: remits.payerId,
        paidOn: remits.paidOn,
      })
      .from(remitClaims)
      .innerJoin(remits, eq(remits.id, remitClaims.remitId))
      .orderBy(asc(remits.paidOn), asc(remits.traceNo), asc(remitClaims.clpIndex));
    const adjRows = await tx.select().from(remitAdjustments);
    const adjByClaim = new Map<string, typeof adjRows>();
    for (const a of adjRows) adjByClaim.set(a.remitClaimId, [...(adjByClaim.get(a.remitClaimId) ?? []), a]);

    const chargeCands: ChargeCand[] = chargeRows.map((c) => ({ ...c, billedCents: cents(c.billedCents) }));
    const chargeById = new Map(chargeCands.map((c) => [c.id, c]));
    const existingClaimMatches = await tx
      .select({ left: matches.leftId, right: matches.rightId })
      .from(matches)
      .where(eq(matches.kind, 'remit_claim_charge'));
    const chargeFor = new Map<string, ChargeCand>();
    for (const m of existingClaimMatches) {
      const c = chargeById.get(m.right);
      if (c) chargeFor.set(m.left, c);
    }
    const unmatchedClaims: RemitClaimCand[] = rcRows
      .filter((r) => !chargeFor.has(r.id))
      .map((r) => ({ ...r, paidCents: cents(r.paidCents) }));
    const claimResult = matchClaims(unmatchedClaims, chargeCands);
    for (const [k, v] of claimResult.chargeFor) chargeFor.set(k, v);
    const newClaimMatches = await insertMatches(tx, claimResult.matches);

    // postings in adjudication order, so a reversal finds the posting it mirrors
    const lastPosting = new Map<string, { idempotencyKey: string; sourceRef: string; lines: LineSpec[] }>();
    for (const r of rcRows) {
      const charge = chargeFor.get(r.id) ?? null;
      const input = {
        trace: r.trace,
        clpIndex: r.clpIndex,
        payerId: r.payerId,
        paidOn: r.paidOn,
        claimIdAsSent: r.claimId,
        chargeClaimId: charge?.claimId ?? null,
        statusCode: r.statusCode,
        paidCents: cents(r.paidCents),
        adjustments: (adjByClaim.get(r.id) ?? []).map((a) => ({ ...a, amountCents: cents(a.amountCents) })),
      };
      const prior = charge ? lastPosting.get(charge.claimId) : undefined;
      const spec =
        charge && isReversal(r.statusCode) && prior ? postReversal(input, prior) : postRemitClaim(input);
      if (!spec) continue;
      specs.push(spec);
      if (charge) {
        if (isReversal(r.statusCode)) lastPosting.delete(charge.claimId);
        else lastPosting.set(charge.claimId, spec);
      }
    }

    // ---- PLB recoupments ----------------------------------------------------------------
    const plbRows = await tx
      .select({
        plbIndex: remitPlb.plbIndex,
        reason: remitPlb.reason,
        amountCents: remitPlb.amountCents,
        refClaimId: remitPlb.refClaimId,
        remitId: remits.id,
        trace: remits.traceNo,
        payerId: remits.payerId,
        paidOn: remits.paidOn,
      })
      .from(remitPlb)
      .innerJoin(remits, eq(remits.id, remitPlb.remitId));
    const recoupments: ExceptionDraft[] = [];
    for (const p of plbRows) {
      const amountCents = cents(p.amountCents);
      const s = postPlb({ ...p, amountCents });
      if (s) specs.push(s);
      recoupments.push({
        type: 'RECOUPMENT',
        key: `RECOUPMENT:${p.trace}:${p.plbIndex}`,
        amountCents: cents(Math.abs(amountCents)),
        refs: {
          remitId: p.remitId,
          trace: p.trace,
          plbIndex: p.plbIndex,
          reason: p.reason,
          refClaimId: p.refClaimId,
        },
        suggestion: [
          {
            action: 'write_off',
            label: 'Accept takeback: write off to contractual adjustments',
            score: 8000,
          },
          { action: 'keep_open', label: 'Keep A/R open and appeal / rebill', score: 6000 },
        ],
      });
    }

    // ---- deposits ↔ ERAs ----------------------------------------------------------------
    const depRows = await tx.select().from(bankLines);
    const remitRows = await tx.select().from(remits);
    const remitById = new Map(remitRows.map((r) => [r.id, r]));
    const existingDepMatches = await tx
      .select({ left: matches.leftId, right: matches.rightId, method: matches.method })
      .from(matches)
      .where(eq(matches.kind, 'deposit_remit'));
    // deposits settled by a resolve action already had their suspense moved by that entry
    const manualDeposits = new Set(
      existingDepMatches.filter((m) => m.method.startsWith('manual')).map((m) => m.left),
    );
    const depById = new Map(depRows.map((d) => [d.id, d]));
    const settledDeposits = new Map<string, string>(); // deposit id → payer
    const settled = { remitIds: new Set<string>(), depositByTrace: new Map<string, string>() };
    for (const m of existingDepMatches) {
      const r = remitById.get(m.right);
      const d = depById.get(m.left);
      if (!r || !d) continue;
      settled.remitIds.add(r.id);
      settled.depositByTrace.set(r.traceNo, d.bankRef);
      settledDeposits.set(d.id, r.payerId);
    }
    const depCands: DepositCand[] = depRows
      .filter((d) => !settledDeposits.has(d.id))
      .map((d) => ({ ...d, amountCents: cents(d.amountCents) }));
    const remitCands: RemitCand[] = remitRows.map((r) => ({ ...r, totalCents: cents(r.paidTotalCents) }));
    const depResult = matchDeposits(depCands, remitCands, DEFAULT_DEPOSIT_OPTIONS, settled);
    const newDepMatches = await insertMatches(tx, depResult.matches);

    // Bank is debited once per deposit. A deposit already parked in suspense that matched now
    // gets a reclass entry instead.
    const depKeys = depRows.map((d) => depositKey(d.lineSha256));
    const postedKind = new Map<string, string>();
    for (let i = 0; i < depKeys.length; i += 1000) {
      const rows = await tx
        .select({ key: journalEntries.idempotencyKey, kind: journalEntries.kind })
        .from(journalEntries)
        .where(inArray(journalEntries.idempotencyKey, depKeys.slice(i, i + 1000)));
      rows.forEach((r) => postedKind.set(r.key, r.kind));
    }
    const reclassFor = new Map<string, string>(); // reclass key → bank ref
    for (const d of depRows) {
      const input = { ...d, amountCents: cents(d.amountCents) };
      const payer = depResult.depositPayer.get(d.id) ?? settledDeposits.get(d.id) ?? null;
      const kind = postedKind.get(depositKey(d.lineSha256));
      if (!kind) {
        const s = postDeposit(input, payer);
        if (s) specs.push(s);
      } else if (kind === 'deposit_suspense' && payer && !manualDeposits.has(d.id)) {
        const s = postSuspenseReclass(input, payer, d.postedOn);
        if (s) {
          specs.push(s);
          reclassFor.set(s.idempotencyKey, d.bankRef);
        }
      }
    }

    const posted = await postEntries(tx, specs);

    // ---- exceptions ---------------------------------------------------------------------
    const drafts = [...claimResult.exceptions, ...recoupments, ...depResult.exceptions];
    const resolvedBy = new Map<string, string | null>();
    for (const [key, bankRef] of reclassFor) {
      const entryId = posted.ids.get(key) ?? null;
      for (const t of ['UNMATCHED_DEPOSIT', 'AMBIGUOUS_MATCH', 'AMOUNT_MISMATCH'])
        resolvedBy.set(idFromKey(`${t}:${bankRef}`), entryId);
    }
    const sync = await syncExceptions(tx, drafts, resolvedBy);
    const byType: Record<string, number> = {};
    for (const d of drafts) byType[d.type] = (byType[d.type] ?? 0) + 1;

    // PGlite never runs autovacuum; without fresh statistics the planner picks poor plans for
    // the dashboard aggregates. Postgres on Neon autovacuums, where this is a cheap no-op.
    if (posted.inserted > 0) await tx.execute(sql`analyze`);

    const tb = await trialBalance(tx);
    const summary: ReconcileSummary = {
      ms: Math.round(performance.now() - t0),
      entriesPosted: posted.inserted,
      newMatches: { depositRemit: newDepMatches, remitClaimCharge: newClaimMatches },
      exceptionsDetected: drafts.length,
      exceptionsAutoResolved: sync.autoResolved,
      byType,
      trialBalanceCents: tb.differenceCents,
    };
    if (posted.inserted > 0 || newDepMatches + newClaimMatches > 0 || sync.autoResolved > 0) {
      await appendAudit(tx, {
        actor: opts.actor ?? 'system',
        action: 'reconcile',
        payload: {
          entriesPosted: summary.entriesPosted,
          newDepositRemitMatches: newDepMatches,
          newRemitClaimMatches: newClaimMatches,
          exceptionsDetected: summary.exceptionsDetected,
          exceptionsAutoResolved: summary.exceptionsAutoResolved,
          trialBalanceCents: tb.differenceCents,
        },
      });
    }
    return summary;
  });
}
