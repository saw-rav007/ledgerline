import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestDb } from '@/lib/db/client';
import { bankLines, charges, matches, remitClaims } from '@/lib/db/schema';
import type { Db } from '@/lib/db/types';
import { loadSampleData } from '@/lib/demo';
import { balanceByPrefix } from '@/lib/ledger/journal';
import { listAudit } from './audit';
import { claimDetail, listClaims } from './claims';
import { arAging, dashboardCash, dashboardExceptions } from './dashboard';
import { depositDetail, listDeposits } from './deposits';
import { listExceptions } from './exceptions';
import { importHistory, latestQuarantine } from './imports';
import { accountDetail, journalPage } from './ledger';
import { listRemittances, remittanceDetail } from './remittances';

let client: Awaited<ReturnType<typeof createTestDb>>;
let db: Db;

beforeAll(async () => {
  client = await createTestDb();
  db = client as unknown as Db;
  await loadSampleData(db);
}, 120_000);

afterAll(async () => {
  await client?.$client.close();
});

it('aggregates integer cents from source data and journal accounts', async () => {
  const [cash, exceptions, aging, bank, payerAr] = await Promise.all([
    dashboardCash(db),
    dashboardExceptions(db),
    arAging(db),
    db.select({ amount: bankLines.amountCents }).from(bankLines),
    balanceByPrefix(db, '1200:'),
  ]);

  for (const value of Object.values(cash)) expect(Number.isSafeInteger(value)).toBe(true);
  expect(cash.received).toBe(bank.reduce((sum, row) => sum + row.amount, 0));
  expect(cash.unreconciled).toBe(cash.suspense + cash.clearing);
  expect(exceptions.length).toBeGreaterThan(0);
  for (const { count, amount } of exceptions) {
    expect(Number.isSafeInteger(count)).toBe(true);
    expect(Number.isSafeInteger(amount)).toBe(true);
  }

  expect(aging.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(aging.payers.length).toBeGreaterThan(0);
  let bucketTotal = 0;
  for (const { current, days31, days61, days90, total } of aging.payers) {
    for (const value of [current, days31, days61, days90, total])
      expect(Number.isSafeInteger(value)).toBe(true);
    const sum = current + days31 + days61 + days90;
    expect(sum).toBe(total);
    bucketTotal += sum;
  }
  expect(bucketTotal).toBe(payerAr);
});

it('caps each list and returns distinct pages for claims and journal entries', async () => {
  const pages = await Promise.all([
    listDeposits(db),
    listRemittances(db),
    listClaims(db),
    listExceptions(db, 1, { status: 'open' }),
    journalPage(db),
    listAudit(db),
    importHistory(db),
  ] as const);
  for (const page of pages) {
    expect(page.rows.length).toBeGreaterThan(0);
    expect(page.rows.length).toBeLessThanOrEqual(100);
  }

  const [claims, journal, account, quarantine] = await Promise.all([
    listClaims(db, 2),
    journalPage(db, 2),
    accountDetail(db, '1000', 2),
    latestQuarantine(db),
  ]);
  for (const page of [claims, journal, account?.entries]) {
    expect(page?.rows.length).toBeGreaterThan(0);
    expect(page?.rows.length).toBeLessThanOrEqual(100);
  }
  expect(pages[2].hasNext).toBe(true);
  expect(pages[4].hasNext).toBe(true);
  const claimIds = new Set(pages[2].rows.map((row) => row.claimId));
  const entryIds = new Set(pages[4].rows.map((row) => row.id));
  expect(claims.rows.some((row) => claimIds.has(row.claimId))).toBe(false);
  expect(journal.rows.some((row) => entryIds.has(row.id))).toBe(false);
  expect(quarantine.length).toBeLessThanOrEqual(50);
});

it('loads linked deposit, ERA, charge and journal records', async () => {
  const [depositMatch] = await db.select().from(matches).where(eq(matches.kind, 'deposit_remit')).limit(1);
  expect(depositMatch).toBeDefined();
  const [deposit, remit, [reversal]] = await Promise.all([
    depositDetail(db, depositMatch!.leftId),
    remittanceDetail(db, depositMatch!.rightId),
    db
      .select({ id: remitClaims.id, claimId: charges.claimId })
      .from(remitClaims)
      .innerJoin(matches, eq(matches.leftId, remitClaims.id))
      .innerJoin(charges, eq(charges.id, matches.rightId))
      .where(eq(remitClaims.statusCode, '22'))
      .limit(1),
  ]);
  expect(deposit?.remits.rows.some((row) => row.remit.id === remit?.remit.id)).toBe(true);
  expect(
    deposit?.journal.rows.some((row) => row.sourceRef === deposit.deposit.bankRef && row.lines.length >= 2),
  ).toBe(true);
  expect(remit?.deposits.rows.some((row) => row.deposit.id === deposit?.deposit.id)).toBe(true);
  expect(remit?.claims.rows.some((row) => row.chargeId !== null)).toBe(true);
  expect(reversal).toBeDefined();

  const charge = await claimDetail(db, reversal!.claimId);
  expect(
    charge?.remits.rows.some((row) => row.claim.id === reversal!.id && row.claim.statusCode === '22'),
  ).toBe(true);
  expect(
    charge?.journal.rows.some((row) => row.sourceRef === reversal!.claimId && row.lines.length >= 2),
  ).toBe(true);
  expect((await accountDetail(db, '1000'))?.entries.rows.length).toBeGreaterThan(0);
});
