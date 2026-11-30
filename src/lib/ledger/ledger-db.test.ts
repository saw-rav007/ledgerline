/** A1/A2: the database itself enforces balance and immutability, not just the app. */
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

/** Drizzle wraps driver errors ("Failed query: ..."); the DB's own message is on `cause`. */
async function rejectsWith(p: Promise<unknown>, re: RegExp): Promise<void> {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { cause?: Error };
    expect(`${err.message} ${err.cause?.message ?? ''}`).toMatch(re);
    return;
  }
  throw new Error(`expected rejection matching ${re}`);
}
import { createTestDb } from '@/lib/db/client';
import { type Db, rowsOf } from '@/lib/db/types';
import { appendAudit, demoTamper, verifyAudit } from '@/lib/audit/store';
import { cents } from '@/lib/money';
import { chartOfAccounts } from './accounts';
import { ensureAccounts, postEntries, trialBalance } from './journal';
import { type EntrySpec, postCharge, postDeposit } from './rules';

let db: Db;
const payers = [{ id: 'P01', name: 'Test payer' }];

beforeEach(async () => {
  db = (await createTestDb()) as unknown as Db;
  await ensureAccounts(db, chartOfAccounts(payers));
});

const charge = (n: number): EntrySpec =>
  postCharge({
    lineSha256: `sha${n}`,
    claimId: `C${n}`,
    dos: '2026-09-01',
    payerId: 'P01',
    billedCents: cents(15000 + n),
  })!;

async function accountId(code: string): Promise<string> {
  return rowsOf<{ id: string }>(await db.execute(sql`select id from accounts where code = ${code}`))[0]!.id;
}

/** Raw insert of an entry with arbitrary lines, bypassing the app's own checks. */
async function rawEntry(key: string, lines: [code: string, debit: number, credit: number][]) {
  const ids = new Map<string, string>();
  for (const [code] of lines) ids.set(code, await accountId(code));
  await db.transaction(async (tx) => {
    const [e] = rowsOf<{ id: string }>(
      await tx.execute(sql`insert into journal_entries (occurred_on, kind, source_ref, idempotency_key)
        values ('2026-09-01', 'resolve', 'x', ${key}) returning id`),
    );
    for (const [code, d, c] of lines) {
      const acc = ids.get(code)!;
      await tx.execute(
        sql`insert into journal_lines (entry_id, account_id, debit_cents, credit_cents) values (${e!.id}, ${acc}, ${d}, ${c})`,
      );
    }
  });
}

describe('DB-enforced balance (A1)', () => {
  it('accepts balanced entries; trial balance is zero', async () => {
    await postEntries(db, [charge(1), charge(2)]);
    const tb = await trialBalance(db);
    expect(tb.differenceCents).toBe(0);
    expect(tb.totalDebitCents).toBe(15001 + 15002);
    expect(tb.entries).toBe(2);
  });

  it('rejects an unbalanced entry at commit, even when inserted with raw SQL', async () => {
    await rejectsWith(
      rawEntry('bad1', [
        ['1000', 100, 0],
        ['1900', 0, 99],
      ]),
      /unbalanced/,
    );
    expect((await trialBalance(db)).entries).toBe(0); // rolled back
  });

  it('rejects an entry with a single line', async () => {
    await expect(rawEntry('bad2', [['1000', 0, 0]])).rejects.toBeDefined();
    await rejectsWith(rawEntry('bad3', [['1000', 100, 0]]), /unbalanced|line/);
  });

  it('rejects an entry with no lines', async () => {
    await rejectsWith(rawEntry('bad4', []), /at least 2/);
  });

  it('rejects a line with both or neither side, or negative amounts (CHECK)', async () => {
    await expect(
      rawEntry('bad5', [
        ['1000', 100, 100],
        ['1900', 0, 0],
      ]),
    ).rejects.toBeDefined();
    await expect(
      rawEntry('bad6', [
        ['1000', -100, 0],
        ['1900', -100, 0],
      ]),
    ).rejects.toBeDefined();
  });

  it('rejects lines appended later to a committed entry', async () => {
    await postEntries(db, [charge(3)]);
    const [e] = rowsOf<{ id: string }>(await db.execute(sql`select id from journal_entries limit 1`));
    const acc = await accountId('1000');
    await rejectsWith(
      db.execute(
        sql`insert into journal_lines (entry_id, account_id, debit_cents, credit_cents) values (${e!.id}, ${acc}, 5, 0)`,
      ),
      /unbalanced/,
    );
  });

  it('the app writer refuses unbalanced specs before touching the DB', async () => {
    const bad = {
      ...charge(4),
      lines: [
        { account: '1000', debit: cents(1), credit: cents(0) },
        { account: '1900', debit: cents(0), credit: cents(2) },
      ],
    };
    await rejectsWith(postEntries(db, [bad]), /unbalanced/);
  });
});

describe('append-only ledger (A2)', () => {
  beforeEach(async () => {
    await postEntries(db, [charge(10)]);
  });
  for (const stmt of [
    sql`update journal_entries set memo = 'edited'`,
    sql`delete from journal_entries`,
    sql`truncate journal_entries cascade`,
    sql`update journal_lines set debit_cents = debit_cents + 1`,
    sql`delete from journal_lines`,
    sql`truncate journal_lines`,
  ]) {
    it(`rejects: ${stmt.queryChunks.map((c) => (typeof c === 'object' && 'value' in c ? (c.value as string[]).join('') : '')).join('')}`, async () => {
      await rejectsWith(db.execute(stmt), /append-only/);
    });
  }

  it('corrections are reversing entries; replays are no-ops', async () => {
    const dep = postDeposit(
      { lineSha256: 'd1', bankRef: 'BR1', postedOn: '2026-09-02', amountCents: cents(500) },
      null,
    )!;
    const first = await postEntries(db, [dep]);
    const again = await postEntries(db, [dep, charge(10)]);
    expect(first.inserted).toBe(1);
    expect(again).toMatchObject({ inserted: 0, skipped: 2 });
    expect((await trialBalance(db)).differenceCents).toBe(0);
  });
});

describe('append-only audit log', () => {
  it('rejects UPDATE/DELETE; the DEMO tamper function is caught by the verifier', async () => {
    for (let i = 0; i < 5; i++) await appendAudit(db, { actor: 'test', action: 'post', payload: { i } });
    expect((await verifyAudit(db)).ok).toBe(true);
    await rejectsWith(db.execute(sql`update audit_events set actor = 'x'`), /append-only/);
    await rejectsWith(db.execute(sql`delete from audit_events`), /append-only/);

    await demoTamper(db, 3, { i: 999 });
    const res = await verifyAudit(db);
    expect(res).toMatchObject({ ok: false, brokenSeq: 3, kind: 'modified' });
    // the bypass flag is transaction-local: a plain update is still refused afterwards
    await rejectsWith(db.execute(sql`update audit_events set actor = 'x'`), /append-only/);
    await demoTamper(db, 3, { i: 2 });
    expect((await verifyAudit(db)).ok).toBe(true);
  });
});
