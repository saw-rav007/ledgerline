import { randomUUID } from 'node:crypto';
import { desc, eq, inArray, sql } from 'drizzle-orm';
import { appendAudit } from '@/lib/audit/store';
import {
  bankLines,
  charges,
  importFiles,
  quarantine,
  remitAdjustments,
  remitClaims,
  remitPlb,
  remits,
  type ImportFile,
  type ImportSource,
} from '@/lib/db/schema/sources';
import type { Db } from '@/lib/db/types';
import { BANK_HEADER, parseBankCsv, type BankRow } from './bank';
import { CHARGES_HEADER, parseChargesCsv, type ChargeRow } from './charges';
import { csvRecords, matchesHeader } from './csv';
import { parse835Lite, type EraRow } from './era';
import { sha256Hex } from './hash';
import { IngestError, type QuarantinedRow } from './validation';

type InputFile = { filename: string; content: string };
export type ImportResult = {
  status: 'imported' | 'already_imported';
  source: ImportSource;
  fileId: string;
  fileSha256: string;
  filename: string;
  rowsTotal: number;
  rowsOk: number;
  rowsDuplicate: number;
  rowsQuarantined: number;
};

const CHUNK_SIZE = 500;
const IMPORT_LOCK = 7_243_002;

function* chunks<T>(rows: readonly T[]): Generator<T[]> {
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) yield rows.slice(i, i + CHUNK_SIZE);
}

function detectSource({ filename, content }: InputFile): ImportSource {
  const extension = filename.toLowerCase();
  const start = content.trimStart();
  if (extension.endsWith('.835') || start.startsWith('ST*') || start.startsWith('ISA*')) return 'remit';
  if (extension.endsWith('.csv')) {
    const header = csvRecords(content).next().value;
    if (matchesHeader(header, BANK_HEADER)) return 'bank';
    if (matchesHeader(header, CHARGES_HEADER)) return 'charges';
  }
  throw new IngestError('Expected a bank CSV, charges CSV, or 835-lite file');
}

function summarize(file: ImportFile) {
  const { id: fileId, source, fileSha256, filename, rowsTotal, rowsOk, rowsQuarantined } = file;
  const rowsDuplicate = rowsTotal - rowsOk - rowsQuarantined;
  return { fileId, source, fileSha256, filename, rowsTotal, rowsOk, rowsDuplicate, rowsQuarantined };
}

async function uniqueRows<T>(
  rows: T[],
  keyOf: (row: T) => string,
  loadExisting: (keys: string[]) => Promise<{ key: string }[]>,
): Promise<T[]> {
  const seen = new Set<string>();
  for (const keys of chunks([...new Set(rows.map(keyOf))])) {
    for (const { key } of await loadExisting(keys)) seen.add(key);
  }
  return rows.filter((row) => {
    const key = keyOf(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function prepareCharges(db: Db, content: string) {
  const { rows, quarantined } = parseChargesCsv(content);
  const rowsTotal = rows.length + quarantined.length;
  const seen = new Map<string, string>();
  for (const ids of chunks([...new Set(rows.map((row) => row.claimId))])) {
    const existing = await db
      .select({ claimId: charges.claimId, lineSha256: charges.lineSha256 })
      .from(charges)
      .where(inArray(charges.claimId, ids));
    for (const { claimId, lineSha256 } of existing) seen.set(claimId, lineSha256);
  }
  const fresh = rows.filter(({ claimId, lineSha256, lineNo, raw }) => {
    const priorLineSha256 = seen.get(claimId);
    if (priorLineSha256 === undefined) {
      seen.set(claimId, lineSha256);
      return true;
    }
    if (priorLineSha256 !== lineSha256) {
      quarantined.push({ lineNo, raw, reason: 'claim_id already imported with different content' });
    }
    return false;
  });
  return { rowsTotal, rows: fresh, quarantined };
}

type PreparedImport = { rowsTotal: number; quarantined: QuarantinedRow[] } & (
  | { source: 'bank'; rows: BankRow[] }
  | { source: 'charges'; rows: ChargeRow[] }
  | { source: 'remit'; rows: EraRow[] }
);

async function prepareImport(db: Db, source: ImportSource, content: string): Promise<PreparedImport> {
  switch (source) {
    case 'bank': {
      const { rows, quarantined } = parseBankCsv(content);
      const fresh = await uniqueRows(
        rows,
        (row) => row.lineSha256,
        (keys) =>
          db.select({ key: bankLines.lineSha256 }).from(bankLines).where(inArray(bankLines.lineSha256, keys)),
      );
      return { source, rowsTotal: rows.length + quarantined.length, rows: fresh, quarantined };
    }
    case 'charges':
      return { source, ...(await prepareCharges(db, content)) };
    case 'remit': {
      const { eras, quarantined } = parse835Lite(content);
      const fresh = await uniqueRows(
        eras,
        (row) => row.traceNo,
        (keys) => db.select({ key: remits.traceNo }).from(remits).where(inArray(remits.traceNo, keys)),
      );
      return { source, rowsTotal: eras.length + quarantined.length, rows: fresh, quarantined };
    }
  }
}

async function insertRemits(db: Db, fileId: string, eras: EraRow[]): Promise<number> {
  const claims: (typeof remitClaims.$inferInsert)[] = [];
  const adjustments: (typeof remitAdjustments.$inferInsert)[] = [];
  const plbs: (typeof remitPlb.$inferInsert)[] = [];
  let inserted = 0;

  for (const batch of chunks(eras)) {
    const ids = await db
      .insert(remits)
      .values(
        batch.map(({ traceNo, payerId, paidTotalCents, paidOn }) => ({
          fileId,
          traceNo,
          payerId,
          paidTotalCents,
          paidOn,
        })),
      )
      .onConflictDoNothing({ target: remits.traceNo })
      .returning({ id: remits.id, traceNo: remits.traceNo });
    inserted += ids.length;
    const idsByTrace = new Map(ids.map(({ id, traceNo }) => [traceNo, id]));
    for (const era of batch) {
      const remitId = idsByTrace.get(era.traceNo);
      if (!remitId) continue;
      for (const { adjustments: claimAdjustments, ...row } of era.claims) {
        const id = randomUUID();
        claims.push({ ...row, id, remitId });
        for (const adjustment of claimAdjustments) adjustments.push({ ...adjustment, remitClaimId: id });
      }
      for (const plb of era.plbs) plbs.push({ ...plb, remitId });
    }
  }
  for (const batch of chunks(claims)) await db.insert(remitClaims).values(batch);
  for (const batch of chunks(adjustments)) await db.insert(remitAdjustments).values(batch);
  for (const batch of chunks(plbs)) await db.insert(remitPlb).values(batch);
  return inserted;
}

async function insertStaging(db: Db, fileId: string, prepared: PreparedImport): Promise<number> {
  let inserted = 0;
  switch (prepared.source) {
    case 'bank':
      for (const batch of chunks(prepared.rows)) {
        const rows = await db
          .insert(bankLines)
          .values(batch.map((row) => ({ ...row, fileId })))
          .onConflictDoNothing({ target: bankLines.lineSha256 })
          .returning({ id: bankLines.id });
        inserted += rows.length;
      }
      return inserted;
    case 'charges':
      for (const batch of chunks(prepared.rows)) {
        const rows = await db
          .insert(charges)
          .values(
            batch.map(({ claimId, patientToken, dos, cpt, billedCents, payerId, lineSha256 }) => ({
              fileId,
              claimId,
              patientToken,
              dos,
              cpt,
              billedCents,
              payerId,
              lineSha256,
            })),
          )
          .onConflictDoNothing({ target: charges.lineSha256 })
          .returning({ id: charges.id });
        inserted += rows.length;
      }
      return inserted;
    case 'remit':
      return insertRemits(db, fileId, prepared.rows);
  }
}

export async function importFile(db: Db, file: InputFile, actor = 'system'): Promise<ImportResult> {
  const fileSha256 = sha256Hex(file.content);
  return db.transaction(async (tx) => {
    // Serialize imports so the duplicate checks and the persisted counts use the same set of rows.
    await tx.execute(sql`select pg_advisory_xact_lock(${IMPORT_LOCK})`);
    const [existing] = await tx.select().from(importFiles).where(eq(importFiles.fileSha256, fileSha256));
    if (existing) return { status: 'already_imported', ...summarize(existing) };

    const source = detectSource(file);
    const prepared = await prepareImport(tx, source, file.content);
    const [record] = await tx
      .insert(importFiles)
      .values({
        source,
        fileSha256,
        filename: file.filename,
        rowsTotal: prepared.rowsTotal,
        rowsOk: prepared.rows.length,
        rowsQuarantined: prepared.quarantined.length,
      })
      .returning();
    const summary = summarize(record!);
    const rowsOk = await insertStaging(tx, summary.fileId, prepared);
    if (rowsOk !== summary.rowsOk) throw new IngestError('Staging changed while importing this file');
    for (const batch of chunks(prepared.quarantined)) {
      await tx.insert(quarantine).values(batch.map((row) => ({ ...row, fileId: summary.fileId })));
    }

    const { filename, rowsTotal, rowsDuplicate, rowsQuarantined } = summary;
    await appendAudit(tx, {
      actor,
      action: 'import',
      payload: { filename, source, fileSha256, rowsTotal, rowsOk, rowsDuplicate, rowsQuarantined },
    });
    return { status: 'imported', ...summary };
  });
}

export async function listImports(db: Db) {
  const files = await db
    .select()
    .from(importFiles)
    .orderBy(desc(importFiles.importedAt), desc(importFiles.id));
  return files.map((file) => ({
    ...file,
    rowsDuplicate: file.rowsTotal - file.rowsOk - file.rowsQuarantined,
  }));
}
