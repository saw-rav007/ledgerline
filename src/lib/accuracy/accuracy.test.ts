/**
 * End-to-end correctness on the synthetic dataset (A1, A3, A4): import everything, reconcile,
 * compare to fixtures/ground-truth.json, then prove re-import and re-reconcile change nothing.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from '@/lib/db/client';
import { type Db } from '@/lib/db/types';
import { loadSampleData, sampleFiles } from '@/lib/demo';
import { importFile } from '@/lib/ingest/import';
import { trialBalance } from '@/lib/ledger/journal';
import { reconcile } from '@/lib/match/reconcile';
import { verifyAudit } from '@/lib/audit/store';
import { type AccuracyReport, type GroundTruth, evaluate, tableCounts } from './evaluate';

const gt = JSON.parse(
  readFileSync(path.join(process.cwd(), 'fixtures', 'ground-truth.json'), 'utf8'),
) as GroundTruth;

let db: Db;
let report: AccuracyReport;
let reconcileMs = 0;

beforeAll(async () => {
  db = (await createTestDb()) as unknown as Db;
  const t0 = performance.now();
  await loadSampleData(db);
  reconcileMs = performance.now() - t0;
  const files = await sampleFiles();
  report = await evaluate(db, gt, async (fileName) => {
    const f = files.find((x) => x.filename === fileName);
    if (!f) return false;
    const before = await tableCounts(db);
    const res = await importFile(db, f);
    return (
      res.status === 'already_imported' && JSON.stringify(before) === JSON.stringify(await tableCounts(db))
    );
  });
}, 300_000);

describe('accuracy vs ground truth', () => {
  it('auto-match precision ≥ 99.5%', () => {
    expect(report.autoMatch.wrong).toEqual([]);
    expect(report.autoMatch.precision).toBeGreaterThanOrEqual(0.995);
  });
  it('auto-match recall is reported and high', () => {
    expect(report.autoMatch.recall).toBeGreaterThanOrEqual(0.99);
  });
  it('exception recall = 100%', () => {
    expect(report.exceptions.recall).toBe(1);
  });
  it('every injected error type has the expected outcome', () => {
    const failed = Object.entries(report.perType).filter(([, t]) => t.passed !== t.instances);
    expect(failed).toEqual([]);
  });
  it('no unexplained exceptions', () => {
    expect(report.exceptions.unexpected).toEqual([]);
  });
  it('trial balance is zero and the audit chain verifies', async () => {
    expect((await trialBalance(db)).differenceCents).toBe(0);
    expect((await verifyAudit(db)).ok).toBe(true);
  });
  it('full 60-day import + reconcile is fast', () => {
    expect(reconcileMs).toBeLessThan(10_000 * 3); // CI headroom; proof.mjs measures the real < 10 s target
  });
});

describe('idempotency (A3)', () => {
  it('re-importing every file and re-running reconcile changes nothing', async () => {
    const before = await tableCounts(db);
    for (const f of await sampleFiles()) expect((await importFile(db, f)).status).toBe('already_imported');
    const r = await reconcile(db);
    expect(r.entriesPosted).toBe(0);
    expect(r.newMatches).toEqual({ depositRemit: 0, remitClaimCharge: 0 });
    expect(await tableCounts(db)).toEqual(before);
  }, 120_000);
});
