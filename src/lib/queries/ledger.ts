import { and, desc, eq, inArray } from 'drizzle-orm';
import { accounts, journalEntries, journalLines } from '@/lib/db/schema';
import type { Db } from '@/lib/db/types';
import { accountBalance, entriesForAccount, trialBalance } from '@/lib/ledger/journal';
import { PAGE_LIMIT, pageOffset, paginate } from './pagination';

export { trialBalance };

export async function journalPage(db: Db, page = 1, sourceRef?: string) {
  const entries = paginate(
    await db
      .select()
      .from(journalEntries)
      .where(sourceRef === undefined ? undefined : eq(journalEntries.sourceRef, sourceRef))
      .orderBy(desc(journalEntries.seq))
      .limit(PAGE_LIMIT)
      .offset(pageOffset(page)),
  );
  const ids = entries.rows.map((entry) => entry.id);
  const lines = ids.length
    ? await db
        .select({
          id: journalLines.id,
          entryId: journalLines.entryId,
          code: accounts.code,
          debit: journalLines.debitCents,
          credit: journalLines.creditCents,
        })
        .from(journalLines)
        .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
        .where(inArray(journalLines.entryId, ids))
        .orderBy(accounts.code, journalLines.id)
    : [];

  const byEntry = new Map<string, typeof lines>();
  for (const line of lines) {
    const group = byEntry.get(line.entryId) ?? [];
    group.push(line);
    byEntry.set(line.entryId, group);
  }
  return {
    ...entries,
    rows: entries.rows.map((entry) => ({ ...entry, lines: byEntry.get(entry.id) ?? [] })),
  };
}

export type JournalRow = Awaited<ReturnType<typeof journalPage>>['rows'][number];

export async function accountDetail(db: Db, code: string, page = 1) {
  const [account] = await db.select().from(accounts).where(eq(accounts.code, code));
  if (!account) return null;

  // The ledger reader supports a limit. Subsequent pages add an offset to the same projection.
  const [balance, rows] = await Promise.all([
    accountBalance(db, code),
    page === 1
      ? entriesForAccount(db, code, PAGE_LIMIT)
      : db
          .select({
            seq: journalEntries.seq,
            occurredOn: journalEntries.occurredOn,
            kind: journalEntries.kind,
            sourceRef: journalEntries.sourceRef,
            memo: journalEntries.memo,
            debit: journalLines.debitCents,
            credit: journalLines.creditCents,
          })
          .from(journalLines)
          .innerJoin(accounts, and(eq(accounts.id, journalLines.accountId), eq(accounts.code, code)))
          .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
          .orderBy(desc(journalEntries.seq))
          .limit(PAGE_LIMIT)
          .offset(pageOffset(page)),
  ]);
  return { account, balance, entries: paginate(rows) };
}
