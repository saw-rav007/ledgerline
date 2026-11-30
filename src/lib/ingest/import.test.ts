import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { verifyAudit } from '@/lib/audit/store';
import { createTestDb } from '@/lib/db/client';
import { auditEvents } from '@/lib/db/schema/audit';
import { charges, quarantine } from '@/lib/db/schema/sources';
import { type Db, rowsOf } from '@/lib/db/types';
import { cents } from '@/lib/money';
import { BANK_HEADER, parseBankCsv } from './bank';
import { CHARGES_HEADER } from './charges';
import { importFile, listImports, type ImportResult } from './import';
import { IngestError } from './validation';

async function snapshot(db: Db) {
  return rowsOf<{
    files: number;
    bank: number;
    remits: number;
    claims: number;
    adjustments: number;
    plbs: number;
    charges: number;
    quarantine: number;
    audit: number;
    deposited: string;
  }>(
    await db.execute(sql`
    select (select count(*)::int from import_files) as files,
           (select count(*)::int from bank_lines) as bank,
           (select count(*)::int from remits) as remits,
           (select count(*)::int from remit_claims) as claims,
           (select count(*)::int from remit_adjustments) as adjustments,
           (select count(*)::int from remit_plb) as plbs,
           (select count(*)::int from charges) as charges,
           (select count(*)::int from quarantine) as quarantine,
           (select count(*)::int from audit_events) as audit,
           (select coalesce(sum(amount_cents), 0)::text from bank_lines) as deposited
  `),
  )[0]!;
}

it('imports and replays every fixture without changing staging or audit counts (A3)', async () => {
  const db = (await createTestDb()) as unknown as Db;
  const dir = join(process.cwd(), 'fixtures', 'sample');
  // Import originals first so resend files exercise byte-level deduplication on the first pass.
  const names = (await readdir(dir)).filter((name) => /\.(csv|835)$/.test(name)).sort();
  const orderedNames = [
    ...names.filter((name) => !name.endsWith('_resend.835')),
    ...names.filter((name) => name.endsWith('_resend.835')),
  ];
  const files = await Promise.all(
    orderedNames.map(async (filename) => ({
      filename,
      content: await readFile(join(dir, filename), 'utf8'),
    })),
  );
  const groundTruth: {
    counts: { eras: number; bankLines: number; remitClaims: number; charges: number };
    totals: { depositedCents?: number };
  } = JSON.parse(await readFile(join(dir, '..', 'ground-truth.json'), 'utf8'));

  const firstPass = new Map<string, ImportResult>();
  for (const file of files) {
    const result = await importFile(db, file, 'fixture-test');
    if (file.filename.endsWith('_resend.835')) {
      const original = firstPass.get(file.filename.replace('_resend', ''));
      expect(original).toBeDefined();
      expect(result).toEqual({ ...original, status: 'already_imported' });
    } else {
      expect(result.status).toBe('imported');
      expect(result.rowsQuarantined).toBe(0);
    }
    firstPass.set(file.filename, result);
  }

  const [firstBank, secondBank] = files.filter(({ filename }) => filename.startsWith('bank_'));
  const firstHashes = new Set(parseBankCsv(firstBank!.content).rows.map((row) => row.lineSha256));
  const overlap = parseBankCsv(secondBank!.content).rows.filter((row) => firstHashes.has(row.lineSha256));
  expect(overlap.length).toBeGreaterThan(0);
  expect(firstPass.get(secondBank!.filename)).toMatchObject({ rowsDuplicate: overlap.length });

  const before = await snapshot(db);
  const uniqueFiles = [...firstPass.values()].filter(({ status }) => status === 'imported').length;
  expect(before).toMatchObject({
    files: uniqueFiles,
    bank: groundTruth.counts.bankLines,
    remits: groundTruth.counts.eras,
    claims: groundTruth.counts.remitClaims,
    charges: groundTruth.counts.charges,
    quarantine: 0,
    audit: uniqueFiles,
  });
  expect(before.adjustments).toBeGreaterThan(0);
  expect(before.plbs).toBeGreaterThan(0);
  if (groundTruth.totals.depositedCents !== undefined) {
    expect(cents(before.deposited)).toBe(cents(groundTruth.totals.depositedCents));
  }

  for (const file of files) {
    const result = await importFile(db, file, 'replay');
    expect(result).toEqual({ ...firstPass.get(file.filename), status: 'already_imported' });
  }
  expect(await snapshot(db)).toEqual(before);

  const extra = await importFile(db, {
    filename: 'bank-extended.csv',
    content: `${secondBank!.content.trimEnd()}\n2026-10-30,12.34,Additional deposit,BR-EXTRA\n`,
  });
  expect(extra).toMatchObject({
    status: 'imported',
    rowsTotal: firstPass.get(secondBank!.filename)!.rowsTotal + 1,
    rowsOk: 1,
    rowsDuplicate: firstPass.get(secondBank!.filename)!.rowsTotal,
    rowsQuarantined: 0,
  });
  expect(await snapshot(db)).toMatchObject({
    bank: before.bank + 1,
    files: before.files + 1,
    audit: before.audit + 1,
  });
  expect((await listImports(db))[0]?.id).toBe(extra.fileId);
  expect(await verifyAudit(db)).toMatchObject({ ok: true });
}, 180_000);

it('quarantines changed charges and counts identical rows without replacing the original', async () => {
  const db = (await createTestDb()) as unknown as Db;
  const header = CHARGES_HEADER.join(',');
  const initial = 'CLM1,PT01,2026-09-01,97035,100.00,P01';
  const original = await importFile(db, { filename: 'original.csv', content: `${header}\n${initial}\n` });
  const changed = 'CLM1,PT01,2026-09-01,97035,200.00,P01';
  const fresh = 'CLM2,PT02,2026-09-01,97035,50.00,P01';
  const input = {
    filename: 'second.csv',
    content: [header, changed, initial, fresh, fresh, 'missing-field'].join('\n'),
  };
  const result = await importFile(db, input, 'tester');
  expect(result).toMatchObject({ rowsTotal: 5, rowsOk: 1, rowsDuplicate: 2, rowsQuarantined: 2 });
  expect(await db.select().from(charges).orderBy(charges.claimId)).toMatchObject([
    { claimId: 'CLM1', fileId: original.fileId, billedCents: 10000 },
    { claimId: 'CLM2', fileId: result.fileId, billedCents: 5000 },
  ]);
  expect(await db.select().from(quarantine).orderBy(quarantine.lineNo)).toMatchObject([
    {
      lineNo: 2,
      raw: changed,
      reason: 'claim_id already imported with different content',
      fileId: result.fileId,
    },
    { lineNo: 6, raw: 'missing-field', fileId: result.fileId },
  ]);
  const [, event] = await db.select().from(auditEvents).orderBy(auditEvents.seq);
  expect(event).toMatchObject({
    actor: 'tester',
    action: 'import',
    payload: {
      filename: input.filename,
      source: 'charges',
      fileSha256: result.fileSha256,
      rowsTotal: 5,
      rowsOk: 1,
      rowsDuplicate: 2,
      rowsQuarantined: 2,
    },
  });
  expect(await importFile(db, { ...input, filename: 'renamed.csv' })).toEqual({
    ...result,
    status: 'already_imported',
  });
  expect((await snapshot(db)).audit).toBe(2);
});

it('deduplicates remits by trace across different files and skips all of their children', async () => {
  const db = (await createTestDb()) as unknown as Db;
  const content =
    [
      'ST*835*0001',
      'BPR*I*9.00',
      'DTM*405*20260908',
      'TRN*1*EFT1*1900000001',
      'N1*PR*NORTHWIND HEALTH PLAN*XV*P01',
      'CLP*CLM1*1*30.00*10.00*0.00',
      'CAS*CO*45*20.00',
      'PLB*9900000001*20260908*WO:CLM1*1.00',
      'SE*9*0001',
    ].join('~') + '~';
  await importFile(db, { filename: 'first.txt', content });
  const result = await importFile(db, { filename: 'second.835', content: `ISA*header~${content}` });
  expect(result).toMatchObject({
    status: 'imported',
    source: 'remit',
    rowsTotal: 1,
    rowsOk: 0,
    rowsDuplicate: 1,
    rowsQuarantined: 0,
  });
  expect(await snapshot(db)).toMatchObject({
    files: 2,
    remits: 1,
    claims: 1,
    adjustments: 1,
    plbs: 1,
    audit: 2,
  });
});

it('serializes concurrent copies and rejects an unknown header without writing rows', async () => {
  const db = (await createTestDb()) as unknown as Db;
  const content = `${BANK_HEADER.join(',')}\n2026-09-01,1.00,Deposit,BR-1`;
  const results = await Promise.all([
    importFile(db, { filename: 'one.csv', content }),
    importFile(db, { filename: 'two.csv', content }),
  ]);
  expect(results.map(({ status }) => status).sort()).toEqual(['already_imported', 'imported']);
  const before = await snapshot(db);
  expect(before).toMatchObject({ files: 1, bank: 1, audit: 1 });
  await expect(
    importFile(db, { filename: 'bad.csv', content: 'date,description,amount,bank_ref' }),
  ).rejects.toThrow(IngestError);
  expect(await snapshot(db)).toEqual(before);
});
