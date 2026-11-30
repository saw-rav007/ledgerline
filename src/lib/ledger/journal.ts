/**
 * Journal writer, trial balance and account drill-down. [lead]
 *
 * postEntries() is idempotent: entries are inserted with ON CONFLICT (idempotency_key) DO
 * NOTHING and lines are written only for entries that were actually inserted. Balance is
 * checked here (fail fast) and again by the DB's deferred constraint triggers at commit.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { accounts, journalEntries, journalLines } from '@/lib/db/schema/ledger';
import { type Db, rowsOf } from '@/lib/db/types';
import { type Cents, cents } from '@/lib/money';
import { type AccountDef } from './accounts';
import { type EntrySpec, type LineSpec, PostingError, assertBalanced } from './rules';

const ENTRY_CHUNK = 500;
const LINE_CHUNK = 2000;

export async function ensureAccounts(db: Db, defs: AccountDef[]): Promise<void> {
  if (defs.length === 0) return;
  await db.insert(accounts).values(defs).onConflictDoNothing({ target: accounts.code });
}

export async function accountIdsByCode(db: Db): Promise<Map<string, string>> {
  const rows = await db.select({ id: accounts.id, code: accounts.code }).from(accounts);
  return new Map(rows.map((r) => [r.code, r.id]));
}

export interface PostResult {
  inserted: number;
  skipped: number;
  /** idempotency key → entry id, for inserted entries only */
  ids: Map<string, string>;
}

/**
 * Runs in a transaction (a savepoint when nested): the DB checks balance at COMMIT, so an
 * entry and its lines must commit together.
 */
export async function postEntries(db: Db, specs: EntrySpec[]): Promise<PostResult> {
  return db.transaction((tx) => postEntriesTx(tx as unknown as Db, specs));
}

async function postEntriesTx(db: Db, specs: EntrySpec[]): Promise<PostResult> {
  const unique = new Map<string, EntrySpec>();
  for (const s of specs) {
    assertBalanced(s);
    if (!unique.has(s.idempotencyKey)) unique.set(s.idempotencyKey, s);
  }
  const all = [...unique.values()];
  const result: PostResult = { inserted: 0, skipped: 0, ids: new Map() };
  if (all.length === 0) return result;

  const accountIds = await accountIdsByCode(db);
  for (let i = 0; i < all.length; i += ENTRY_CHUNK) {
    const chunk = all.slice(i, i + ENTRY_CHUNK);
    const inserted = await db
      .insert(journalEntries)
      .values(
        chunk.map((s) => ({
          idempotencyKey: s.idempotencyKey,
          kind: s.kind,
          occurredOn: s.occurredOn,
          sourceRef: s.sourceRef,
          memo: s.memo,
        })),
      )
      .onConflictDoNothing({ target: journalEntries.idempotencyKey })
      .returning({ id: journalEntries.id, key: journalEntries.idempotencyKey });

    const idByKey = new Map(inserted.map((r) => [r.key, r.id]));
    const lines: (typeof journalLines.$inferInsert)[] = [];
    for (const s of chunk) {
      const entryId = idByKey.get(s.idempotencyKey);
      if (!entryId) continue;
      for (const l of s.lines) {
        const accountId = accountIds.get(l.account);
        if (!accountId) throw new PostingError(`unknown account ${l.account} in ${s.idempotencyKey}`);
        lines.push({ entryId, accountId, debitCents: l.debit, creditCents: l.credit });
      }
    }
    for (let j = 0; j < lines.length; j += LINE_CHUNK) {
      await db.insert(journalLines).values(lines.slice(j, j + LINE_CHUNK));
    }
    result.inserted += inserted.length;
    result.skipped += chunk.length - inserted.length;
    for (const [k, v] of idByKey) result.ids.set(k, v);
  }
  return result;
}

/** Lines of previously posted entries (by idempotency key), with account codes. */
export async function entryLinesByKey(
  db: Db,
  keys: string[],
): Promise<Map<string, { id: string; sourceRef: string; lines: LineSpec[] }>> {
  const out = new Map<string, { id: string; sourceRef: string; lines: LineSpec[] }>();
  for (let i = 0; i < keys.length; i += 1000) {
    const rows = await db
      .select({
        id: journalEntries.id,
        key: journalEntries.idempotencyKey,
        sourceRef: journalEntries.sourceRef,
        account: accounts.code,
        debit: journalLines.debitCents,
        credit: journalLines.creditCents,
      })
      .from(journalEntries)
      .innerJoin(journalLines, eq(journalLines.entryId, journalEntries.id))
      .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
      .where(inArray(journalEntries.idempotencyKey, keys.slice(i, i + 1000)));
    for (const r of rows) {
      let e = out.get(r.key);
      if (!e) out.set(r.key, (e = { id: r.id, sourceRef: r.sourceRef, lines: [] }));
      e.lines.push({ account: r.account, debit: cents(r.debit), credit: cents(r.credit) });
    }
  }
  return out;
}

export async function existingKeys(db: Db, keys: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < keys.length; i += 1000) {
    const rows = await db
      .select({ key: journalEntries.idempotencyKey })
      .from(journalEntries)
      .where(inArray(journalEntries.idempotencyKey, keys.slice(i, i + 1000)));
    rows.forEach((r) => out.add(r.key));
  }
  return out;
}

export interface TrialBalanceRow {
  code: string;
  name: string;
  type: string;
  debitCents: Cents;
  creditCents: Cents;
  balanceCents: Cents; // debit − credit
}

export interface TrialBalance {
  rows: TrialBalanceRow[];
  totalDebitCents: Cents;
  totalCreditCents: Cents;
  /** Σ debits − Σ credits over the whole ledger: always 0 */
  differenceCents: Cents;
  entries: number;
  lines: number;
}

export async function trialBalance(db: Db): Promise<TrialBalance> {
  const res = await db.execute(sql`
    select a.code, a.name, a.type,
           coalesce(sum(l.debit_cents), 0)::text as debit,
           coalesce(sum(l.credit_cents), 0)::text as credit,
           count(l.id)::int as n
    from accounts a left join journal_lines l on l.account_id = a.id
    group by a.code, a.name, a.type
    order by a.code`);
  const rows = rowsOf<{ code: string; name: string; type: string; debit: string; credit: string; n: number }>(
    res,
  );
  let d = 0;
  let c = 0;
  let lines = 0;
  const out: TrialBalanceRow[] = rows.map((r) => {
    const debitCents = cents(r.debit);
    const creditCents = cents(r.credit);
    d += debitCents;
    c += creditCents;
    lines += r.n;
    return {
      code: r.code,
      name: r.name,
      type: r.type,
      debitCents,
      creditCents,
      balanceCents: cents(debitCents - creditCents),
    };
  });
  const [{ n: entries = 0 } = {}] = rowsOf<{ n: number }>(
    await db.execute(sql`select count(*)::int as n from journal_entries`),
  );
  return {
    rows: out,
    totalDebitCents: cents(d),
    totalCreditCents: cents(c),
    differenceCents: cents(d - c),
    entries,
    lines,
  };
}

export async function accountBalance(db: Db, code: string): Promise<Cents> {
  const res = await db.execute(sql`
    select (coalesce(sum(l.debit_cents),0) - coalesce(sum(l.credit_cents),0))::text as b
    from journal_lines l join accounts a on a.id = l.account_id where a.code = ${code}`);
  return cents(rowsOf<{ b: string }>(res)[0]?.b ?? '0');
}

/** Σ balance over accounts whose code starts with a prefix (e.g. '1100:' for all clearing). */
export async function balanceByPrefix(db: Db, prefix: string): Promise<Cents> {
  const res = await db.execute(sql`
    select (coalesce(sum(l.debit_cents),0) - coalesce(sum(l.credit_cents),0))::text as b
    from journal_lines l join accounts a on a.id = l.account_id where a.code like ${prefix + '%'}`);
  return cents(rowsOf<{ b: string }>(res)[0]?.b ?? '0');
}

export async function entriesForAccount(db: Db, code: string, limit = 200) {
  return db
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
    .orderBy(sql`${journalEntries.seq} desc`)
    .limit(limit);
}
