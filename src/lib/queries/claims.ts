import { and, desc, eq, getTableColumns, sql } from 'drizzle-orm';
import { charges, matches, remitClaims, remits } from '@/lib/db/schema';
import type { Db } from '@/lib/db/types';
import { cents } from '@/lib/money';
import { journalPage } from './ledger';
import { PAGE_LIMIT, pageOffset, paginate } from './pagination';

const chargeWithBalance = {
  ...getTableColumns(charges),
  openAr: sql`(
    select coalesce(sum(l.debit_cents - l.credit_cents), 0)::text
    from journal_entries e
    join journal_lines l on l.entry_id = e.id join accounts a on a.id = l.account_id
    where e.source_ref = ${charges.claimId} and a.code like '1200:%'
  )`.mapWith(cents),
};

export async function listClaims(db: Db, page = 1, query = '') {
  const rows = await db
    .select(chargeWithBalance)
    .from(charges)
    .where(query ? sql`strpos(${charges.claimId}, ${query}) > 0` : undefined)
    .orderBy(desc(charges.dos), charges.claimId)
    .limit(PAGE_LIMIT)
    .offset(pageOffset(page));
  return paginate(rows);
}

export async function claimDetail(db: Db, claimId: string, pages = { remits: 1, journal: 1 }) {
  const [charge] = await db.select(chargeWithBalance).from(charges).where(eq(charges.claimId, claimId));
  if (!charge) return null;

  const [linked, journal] = await Promise.all([
    db
      .select({ remit: remits, claim: remitClaims, match: matches })
      .from(matches)
      .innerJoin(remitClaims, eq(remitClaims.id, matches.leftId))
      .innerJoin(remits, eq(remits.id, remitClaims.remitId))
      .where(and(eq(matches.kind, 'remit_claim_charge'), eq(matches.rightId, charge.id)))
      .orderBy(desc(remits.paidOn), remits.id, remitClaims.clpIndex)
      .limit(PAGE_LIMIT)
      .offset(pageOffset(pages.remits)),
    journalPage(db, pages.journal, claimId),
  ]);
  return { charge, remits: paginate(linked), journal };
}
