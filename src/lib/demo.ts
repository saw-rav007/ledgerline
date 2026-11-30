/**
 * Demo data loader: imports the committed synthetic sample files and reconciles.
 * Used by the "Load sample files" action, the e2e setup, the accuracy run and (in DEMO_MODE)
 * on first request when the database is empty.
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { type Db, rowsOf } from '@/lib/db/types';
import { type ImportResult, importFile } from '@/lib/ingest/import';
import { type ReconcileSummary, reconcile } from '@/lib/match/reconcile';

export const SAMPLE_DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), 'fixtures', 'sample');

/** Sample files in a fixed order: charges, then bank exports and ERA files by name. */
export async function sampleFiles(dir = SAMPLE_DIR): Promise<{ filename: string; content: string }[]> {
  // dir is the fixed sample folder (or a test-provided path), never user input
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  const names = (await readdir(dir)).filter((n) => /\.(csv|835)$/.test(n));
  const rank = (n: string) => (n.startsWith('charges') ? 0 : n.startsWith('bank') ? 1 : 2);
  names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return Promise.all(
    names.map(async (filename) => ({
      filename,
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- names come from readdir above
      content: await readFile(path.join(/*turbopackIgnore: true*/ dir, filename), 'utf8'),
    })),
  );
}

export async function loadSampleData(
  db: Db,
  actor = 'system',
): Promise<{ imports: ImportResult[]; reconcile: ReconcileSummary }> {
  const imports: ImportResult[] = [];
  for (const f of await sampleFiles()) imports.push(await importFile(db, f, actor));
  return { imports, reconcile: await reconcile(db, { actor }) };
}

let ensuring: Promise<void> | null = null;

/** DEMO_MODE (default on): make sure the demo has data the first time anyone looks. */
export async function ensureDemoData(db: Db): Promise<void> {
  if (process.env.DEMO_MODE === '0') return;
  ensuring ??= (async () => {
    const [row] = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from import_files`));
    if ((row?.n ?? 0) === 0) await loadSampleData(db, 'system:demo-seed');
  })().catch((e: unknown) => {
    ensuring = null;
    throw e;
  });
  return ensuring;
}
