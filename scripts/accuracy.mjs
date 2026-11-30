import { isDeepStrictEqual, parseArgs } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { evaluate, tableCounts } from '../src/lib/accuracy/evaluate.ts';
import { verifyAudit } from '../src/lib/audit/store.ts';
import { runTamperSuite } from '../src/lib/audit/tamper.ts';
import { createTestDb } from '../src/lib/db/client.ts';
import { loadSampleData, sampleFiles } from '../src/lib/demo.ts';
import { importFile } from '../src/lib/ingest/import.ts';
import { trialBalance } from '../src/lib/ledger/journal.ts';
import { reconcile } from '../src/lib/match/reconcile.ts';
import { median } from './lib/measure.mjs';

async function inspect(db) {
  const groundTruth = JSON.parse(await readFile('fixtures/ground-truth.json', 'utf8'));
  const files = await sampleFiles();
  const report = await evaluate(db, groundTruth, async (filename) => {
    const file = files.find((sample) => sample.filename === filename);
    if (!file) return false;
    const before = await tableCounts(db);
    const result = await importFile(db, file);
    return result.status === 'already_imported' && isDeepStrictEqual(before, await tableCounts(db));
  });
  const { differenceCents: trialBalanceCents } = await trialBalance(db);
  const { ok: auditOk } = await verifyAudit(db);
  const counts = await tableCounts(db);

  for (const file of files) await importFile(db, file);
  await reconcile(db);
  const reimportChangedRows = !isDeepStrictEqual(counts, await tableCounts(db));
  return { report, trialBalanceCents, auditOk, counts, reimportChangedRows };
}

async function main() {
  const { values } = parseArgs({
    options: { json: { type: 'string' }, runs: { type: 'string', default: '3' } },
  });
  const runCount = Number(values.runs);
  if (!/^\d+$/.test(values.runs) || !Number.isSafeInteger(runCount) || runCount < 1) {
    throw new Error('--runs must be a positive integer');
  }

  const runs = [];
  const totals = [];
  let result;
  for (let run = 1; run <= runCount; run++) {
    const db = await createTestDb();
    try {
      const start = performance.now();
      const loaded = await loadSampleData(db);
      const total = (performance.now() - start) / 1000;
      const seconds = loaded.reconcile.ms / 1000;
      runs.push(seconds);
      totals.push(total);
      console.log(
        `Run ${run}/${runCount}: reconcile ${seconds.toFixed(2)} s, import + reconcile ${total.toFixed(2)} s`,
      );
      if (run === runCount) result = await inspect(db);
    } finally {
      await db.$client.close();
    }
  }

  const reconcileSeconds = median(runs);
  const importReconcileSeconds = median(totals);
  const tamper = runTamperSuite(20);
  const { report, trialBalanceCents, auditOk, counts, reimportChangedRows } = result;
  const { autoMatch, exceptions, perType } = report;
  const failures = [];

  console.log(
    `Median reconcile: ${reconcileSeconds.toFixed(2)} s; import + reconcile: ${importReconcileSeconds.toFixed(2)} s`,
  );
  console.log(`Auto-match precision: ${autoMatch.precision} (${autoMatch.correct}/${autoMatch.predicted})`);
  console.log(`Auto-match recall: ${autoMatch.recall} (${autoMatch.correct}/${autoMatch.truth})`);
  console.log(`Exception recall: ${exceptions.recall} (${exceptions.found}/${exceptions.expected})`);
  console.log(`Unexpected exceptions: ${exceptions.unexpected.length}`);
  for (const [type, { passed, instances, failedIds }] of Object.entries(perType)) {
    console.log(`  ${type}: ${passed}/${instances}`);
    if (passed !== instances) failures.push(`${type} failed: ${failedIds.join(', ')}`);
  }
  console.log(`Trial balance difference: ${trialBalanceCents} cents`);
  console.log(`Audit chain: ${auditOk ? 'verified' : 'verification failed'}`);
  console.log(`Re-import and reconcile changed row counts: ${reimportChangedRows}`);
  console.log(`Tamper detection: ${tamper.detected}/${tamper.cases} cases`);

  if (values.json !== undefined) {
    await mkdir(dirname(values.json), { recursive: true });
    await writeFile(
      values.json,
      `${JSON.stringify({ reconcileSeconds, importReconcileSeconds, runs, ...result, tamper }, null, 2)}\n`,
    );
  }

  if (autoMatch.precision < 0.995) failures.push('auto-match precision is below 0.995');
  if (exceptions.recall < 1) failures.push('exception recall is below 1');
  if (trialBalanceCents !== 0) failures.push('trial balance is nonzero');
  if (reimportChangedRows) failures.push('re-import and reconcile changed row counts');
  if (tamper.detected < tamper.cases) failures.push('tamper cases went undetected');
  if (failures.length) throw new Error(failures.join('\n'));
}

try {
  await main();
} catch (error) {
  console.error(`Accuracy failed: ${error.message}`);
  process.exitCode = 1;
}
