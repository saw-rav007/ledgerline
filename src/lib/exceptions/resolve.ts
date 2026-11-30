/**
 * Resolve actions. Each one runs in a transaction and writes balanced journal entries plus an
 * audit event; `ignore` writes no entry but is still audited. [lead]
 *
 *   UNMATCHED_DEPOSIT / AMBIGUOUS_MATCH (deposit)  match_remits      Dr Suspense / Cr Payer clearing
 *   UNMATCHED_REMIT                                match_deposit     Dr Suspense / Cr Payer clearing
 *   AMOUNT_MISMATCH                                accept_for_remit  Dr Suspense / Cr Payer clearing (deposit amount;
 *                                                                    the clearing residual stays visible)
 *   DUPLICATE_PAYMENT                              refund_payable    Dr Suspense / Cr Recoupments payable
 *   UNKNOWN_CLAIM / AMBIGUOUS_MATCH (claim)        link_charge       Dr Suspense / Cr A/R (+ CO/PR adjustments)
 *   RECOUPMENT                                     write_off         Dr Contractual adj. / Cr A/R:payer
 *   any                                            ignore            no entry (status ignored)
 */
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { appendAudit } from '@/lib/audit/store';
import { bankLines, exceptions, matches, remitAdjustments, remitClaims, remits } from '@/lib/db/schema';
import { charges } from '@/lib/db/schema/sources';
import { type Db } from '@/lib/db/types';
import { ACC } from '@/lib/ledger/accounts';
import { postEntries } from '@/lib/ledger/journal';
import { type Move, postResolve } from '@/lib/ledger/rules';
import { cents } from '@/lib/money';

export const resolveInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('match_remits'), remitIds: z.array(z.uuid()).min(1).max(6) }),
  z.object({ action: z.literal('match_deposit'), depositId: z.uuid() }),
  z.object({ action: z.literal('accept_for_remit') }),
  z.object({ action: z.literal('refund_payable') }),
  z.object({ action: z.literal('link_charge'), chargeId: z.uuid() }),
  z.object({ action: z.literal('write_off') }),
  z.object({ action: z.literal('ignore') }),
]);
export type ResolveInput = z.infer<typeof resolveInput>;

export class ResolveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResolveError';
  }
}

export interface ResolveResult {
  exceptionId: string;
  status: 'resolved' | 'ignored';
  entryId: string | null;
}

const today = () => new Date().toISOString().slice(0, 10);

export async function resolveException(
  db: Db,
  exceptionId: string,
  input: ResolveInput,
  actor = 'demo-user',
): Promise<ResolveResult> {
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db;
    const [ex] = await tx.select().from(exceptions).where(eq(exceptions.id, exceptionId));
    if (!ex) throw new ResolveError('exception not found');
    if (ex.status !== 'open') throw new ResolveError(`exception is already ${ex.status}`);
    const refs = ex.refs as Record<string, unknown>;
    const str = (k: string) => (typeof refs[k] === 'string' ? (refs[k] as string) : null);

    const finish = async (
      entryId: string | null,
      status: 'resolved' | 'ignored',
      extra: Record<string, string | number> = {},
    ) => {
      await tx
        .update(exceptions)
        .set({ status, resolvedAt: new Date(), resolvedByEntry: entryId })
        .where(eq(exceptions.id, ex.id));
      await appendAudit(tx, {
        actor,
        action: status === 'ignored' ? 'ignore_exception' : 'resolve_exception',
        payload: {
          exceptionId: ex.id,
          type: ex.type,
          action: input.action,
          entryId,
          amountCents: ex.amountCents,
          ...extra,
        },
      });
      return { exceptionId: ex.id, status, entryId };
    };

    const post = async (sourceRef: string, memo: string, moves: Move[]) => {
      const spec = postResolve(ex.id, input.action, today(), sourceRef, memo, moves);
      if (!spec) throw new ResolveError('nothing to post');
      const res = await postEntries(tx, [spec]);
      const id = res.ids.get(spec.idempotencyKey);
      if (!id) throw new ResolveError('resolution already posted');
      return id;
    };

    const loadDeposit = async (id: string | null) => {
      if (!id) throw new ResolveError('exception has no deposit');
      const [d] = await tx.select().from(bankLines).where(eq(bankLines.id, id));
      if (!d) throw new ResolveError('deposit not found');
      const already = await tx
        .select()
        .from(matches)
        .where(and(eq(matches.kind, 'deposit_remit'), eq(matches.leftId, d.id)));
      if (already.length) throw new ResolveError('deposit is already matched');
      return d;
    };

    /** Settle a suspense deposit against ERAs whose totals sum exactly to it. */
    const settle = async (
      depositId: string | null,
      remitIds: string[],
      method: string,
      requireExact: boolean,
    ) => {
      const d = await loadDeposit(depositId);
      const rs = await tx.select().from(remits).where(inArray(remits.id, remitIds));
      if (rs.length !== remitIds.length) throw new ResolveError('ERA not found');
      const payers = new Set(rs.map((r) => r.payerId));
      if (payers.size !== 1) throw new ResolveError('ERAs must belong to one payer');
      const taken = await tx
        .select()
        .from(matches)
        .where(and(eq(matches.kind, 'deposit_remit'), inArray(matches.rightId, remitIds)));
      if (taken.length) throw new ResolveError('an ERA is already settled');
      const total = rs.reduce((s, r) => s + r.paidTotalCents, 0);
      if (requireExact && total !== d.amountCents)
        throw new ResolveError('ERA totals do not sum to the deposit');
      const payerId = rs[0]!.payerId;
      const entryId = await post(
        d.bankRef,
        `Resolve ${ex.type}: deposit ${d.bankRef} → ${rs.map((r) => r.traceNo).join(', ')}`,
        [[ACC.suspense, ACC.clearing(payerId), cents(d.amountCents)]],
      );
      await tx
        .insert(matches)
        .values(
          rs.map((r) => ({
            kind: 'deposit_remit' as const,
            leftId: d.id,
            rightId: r.id,
            score: 10000,
            method,
            components: { manual: 1 },
          })),
        )
        .onConflictDoNothing();
      // the ERAs' own UNMATCHED_REMIT exceptions are settled by the same entry
      const openRemit = await tx
        .select()
        .from(exceptions)
        .where(and(eq(exceptions.type, 'UNMATCHED_REMIT'), eq(exceptions.status, 'open')));
      for (const o of openRemit.filter((o) =>
        remitIds.includes((o.refs as { remitId?: string }).remitId ?? ''),
      ))
        await tx
          .update(exceptions)
          .set({ status: 'resolved', resolvedAt: new Date(), resolvedByEntry: entryId })
          .where(eq(exceptions.id, o.id));
      return entryId;
    };

    if (input.action === 'ignore') return finish(null, 'ignored');

    switch (ex.type) {
      case 'UNMATCHED_DEPOSIT':
      case 'AMBIGUOUS_MATCH':
        if (input.action === 'match_remits' && str('depositId'))
          return finish(await settle(str('depositId'), input.remitIds, 'manual', true), 'resolved');
        if (input.action === 'link_charge' && str('remitClaimId')) break; // claim-level ambiguity, below
        throw new ResolveError(`${input.action} does not apply to ${ex.type}`);
      case 'UNMATCHED_REMIT':
        if (input.action === 'match_deposit') {
          const remitId = str('remitId');
          if (!remitId) throw new ResolveError('exception has no ERA');
          return finish(await settle(input.depositId, [remitId], 'manual', true), 'resolved');
        }
        throw new ResolveError(`${input.action} does not apply to ${ex.type}`);
      case 'AMOUNT_MISMATCH':
        if (input.action === 'accept_for_remit') {
          const remitId = str('remitId');
          if (!remitId) throw new ResolveError('exception has no ERA');
          return finish(
            await settle(str('depositId'), [remitId], 'manual_amount_mismatch', false),
            'resolved',
          );
        }
        throw new ResolveError(`${input.action} does not apply to ${ex.type}`);
      case 'DUPLICATE_PAYMENT':
        if (input.action === 'refund_payable') {
          const d = await loadDeposit(str('depositId'));
          const entryId = await post(d.bankRef, `Duplicate payment ${d.bankRef}: refund owed to payer`, [
            [ACC.suspense, ACC.recoupPayable, cents(d.amountCents)],
          ]);
          return finish(entryId, 'resolved');
        }
        throw new ResolveError(`${input.action} does not apply to ${ex.type}`);
      case 'RECOUPMENT':
        if (input.action === 'write_off') {
          const [r] = await tx
            .select()
            .from(remits)
            .where(eq(remits.id, str('remitId') ?? ''));
          if (!r) throw new ResolveError('ERA not found');
          const entryId = await post(
            str('refClaimId') ?? r.traceNo,
            `Recoupment in ${r.traceNo} written off`,
            [[ACC.contractual, ACC.ar(r.payerId), cents(ex.amountCents)]],
          );
          return finish(entryId, 'resolved');
        }
        throw new ResolveError(`${input.action} does not apply to ${ex.type}`);
      case 'UNKNOWN_CLAIM':
        break;
    }

    // ---- link an ERA claim (held in suspense) to a charge --------------------------------
    if (input.action !== 'link_charge')
      throw new ResolveError(`${input.action} does not apply to ${ex.type}`);
    const remitClaimId = str('remitClaimId');
    if (!remitClaimId) throw new ResolveError('exception has no ERA claim');
    const [rc] = await tx
      .select({
        id: remitClaims.id,
        paid: remitClaims.paidCents,
        status: remitClaims.statusCode,
        payerId: remits.payerId,
        trace: remits.traceNo,
      })
      .from(remitClaims)
      .innerJoin(remits, eq(remits.id, remitClaims.remitId))
      .where(eq(remitClaims.id, remitClaimId));
    if (!rc) throw new ResolveError('ERA claim not found');
    const [ch] = await tx.select().from(charges).where(eq(charges.id, input.chargeId));
    if (!ch) throw new ResolveError('charge not found');
    const linked = await tx
      .select()
      .from(matches)
      .where(and(eq(matches.kind, 'remit_claim_charge'), eq(matches.leftId, rc.id)));
    if (linked.length) throw new ResolveError('ERA claim is already linked');
    const adjs = await tx.select().from(remitAdjustments).where(eq(remitAdjustments.remitClaimId, rc.id));
    const ar = ACC.ar(rc.payerId);
    const moves: Move[] = [[ACC.suspense, ar, cents(rc.paid)]];
    for (const a of adjs)
      moves.push([
        a.groupCode === 'PR' ? ACC.patientAr : rc.status === '4' ? ACC.denials : ACC.contractual,
        ar,
        cents(a.amountCents),
      ]);
    const entryId = await post(ch.claimId, `ERA ${rc.trace} claim linked to charge ${ch.claimId}`, moves);
    await tx
      .insert(matches)
      .values({
        kind: 'remit_claim_charge',
        leftId: rc.id,
        rightId: ch.id,
        score: 10000,
        method: 'manual',
        components: { manual: 1 },
      })
      .onConflictDoNothing();
    return finish(entryId, 'resolved', { chargeClaimId: ch.claimId });
  });
}
