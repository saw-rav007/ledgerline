import { and, desc, eq, getTableColumns, sql } from 'drizzle-orm';
import {
  bankLines,
  charges,
  matches,
  remitAdjustments,
  remitClaims,
  remitPlb,
  remits,
} from '@/lib/db/schema';
import type { Db } from '@/lib/db/types';
import { PAGE_LIMIT, pageOffset, paginate } from './pagination';

export async function listRemittances(db: Db, page = 1) {
  const rows = await db
    .select({
      ...getTableColumns(remits),
      claimsCount: sql<number>`(select count(*)::int from remit_claims rc where rc.remit_id = ${remits.id})`,
      depositCount: sql<number>`(
      select count(*)::int from matches m where m.kind = 'deposit_remit' and m.right_id = ${remits.id}
    )`,
    })
    .from(remits)
    .orderBy(desc(remits.paidOn), desc(remits.id))
    .limit(PAGE_LIMIT)
    .offset(pageOffset(page));
  return paginate(rows);
}

export async function remittanceDetail(
  db: Db,
  id: string,
  pages = { claims: 1, adjustments: 1, plb: 1, deposits: 1 },
) {
  const [remit] = await db.select().from(remits).where(eq(remits.id, id));
  if (!remit) return null;

  const [claims, adjustments, plb, deposits] = await Promise.all([
    db
      .select({ claim: remitClaims, chargeId: charges.claimId, score: matches.score, method: matches.method })
      .from(remitClaims)
      .leftJoin(matches, and(eq(matches.kind, 'remit_claim_charge'), eq(matches.leftId, remitClaims.id)))
      .leftJoin(charges, eq(charges.id, matches.rightId))
      .where(eq(remitClaims.remitId, id))
      .orderBy(remitClaims.clpIndex, matches.id)
      .limit(PAGE_LIMIT)
      .offset(pageOffset(pages.claims)),
    db
      .select({ adjustment: remitAdjustments, claimId: remitClaims.claimId, clpIndex: remitClaims.clpIndex })
      .from(remitAdjustments)
      .innerJoin(remitClaims, eq(remitClaims.id, remitAdjustments.remitClaimId))
      .where(eq(remitClaims.remitId, id))
      .orderBy(remitClaims.clpIndex, remitAdjustments.id)
      .limit(PAGE_LIMIT)
      .offset(pageOffset(pages.adjustments)),
    db
      .select()
      .from(remitPlb)
      .where(eq(remitPlb.remitId, id))
      .orderBy(remitPlb.plbIndex)
      .limit(PAGE_LIMIT)
      .offset(pageOffset(pages.plb)),
    db
      .select({ deposit: bankLines, match: matches })
      .from(matches)
      .innerJoin(bankLines, eq(bankLines.id, matches.leftId))
      .where(and(eq(matches.kind, 'deposit_remit'), eq(matches.rightId, id)))
      .orderBy(bankLines.postedOn, bankLines.id)
      .limit(PAGE_LIMIT)
      .offset(pageOffset(pages.deposits)),
  ]);
  return {
    remit,
    claims: paginate(claims),
    adjustments: paginate(adjustments),
    plb: paginate(plb),
    deposits: paginate(deposits),
  };
}
