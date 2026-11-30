import { and, desc, eq, getTableColumns, sql } from 'drizzle-orm';
import { bankLines, exceptions, matches, remits } from '@/lib/db/schema';
import type { Db } from '@/lib/db/types';
import { journalPage } from './ledger';
import { PAGE_LIMIT, pageOffset, paginate } from './pagination';

export async function listDeposits(db: Db, page = 1) {
  const rows = await db
    .select({
      ...getTableColumns(bankLines),
      matchMethod: sql<string | null>`(
      select m.method from matches m where m.kind = 'deposit_remit'
      and m.left_id = ${bankLines.id} order by m.score desc, m.id limit 1
    )`,
      matchScore: sql<number | null>`(
      select max(m.score) from matches m where m.kind = 'deposit_remit'
      and m.left_id = ${bankLines.id}
    )`,
      exceptionType: sql<string | null>`(
      select e.type from exceptions e where e.status = 'open'
      and e.refs->>'depositId' = ${bankLines.id}::text order by e.created_at desc, e.id limit 1
    )`,
    })
    .from(bankLines)
    .orderBy(desc(bankLines.postedOn), desc(bankLines.id))
    .limit(PAGE_LIMIT)
    .offset(pageOffset(page));
  return paginate(rows);
}

export async function depositDetail(db: Db, id: string, pages = { remits: 1, exceptions: 1, journal: 1 }) {
  const [deposit] = await db.select().from(bankLines).where(eq(bankLines.id, id));
  if (!deposit) return null;

  const [linked, open, journal] = await Promise.all([
    db
      .select({ remit: remits, match: matches })
      .from(matches)
      .innerJoin(remits, eq(remits.id, matches.rightId))
      .where(and(eq(matches.kind, 'deposit_remit'), eq(matches.leftId, id)))
      .orderBy(remits.paidOn, remits.id)
      .limit(PAGE_LIMIT)
      .offset(pageOffset(pages.remits)),
    db
      .select()
      .from(exceptions)
      .where(and(eq(exceptions.status, 'open'), sql`${exceptions.refs}->>'depositId' = ${id}`))
      .orderBy(desc(exceptions.createdAt), desc(exceptions.id))
      .limit(PAGE_LIMIT)
      .offset(pageOffset(pages.exceptions)),
    journalPage(db, pages.journal, deposit.bankRef),
  ]);
  return { deposit, remits: paginate(linked), exceptions: paginate(open), journal };
}
