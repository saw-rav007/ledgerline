/**
 * Nightly reset of the disposable public demo database. [lead]
 * Truncate + deterministic reseed + integrity checks run in ONE transaction: viewers never see
 * an empty or half-seeded ledger, and any failure (including a failed integrity check) rolls
 * back to the previous data. Refuses to run unless DEMO_MODE is explicitly "1".
 */
import { type Db } from '@/lib/db/types';
import { sql } from 'drizzle-orm';
import { verifyAudit } from '@/lib/audit/store';
import { loadSampleData } from '@/lib/demo';
import { trialBalance } from '@/lib/ledger/journal';

export type ResetSummary = { auditEvents: number; trialBalanceCents: number; reconcileMs: number };

export class DemoResetRefused extends Error {}

export async function resetDemo(db: Db, env: NodeJS.ProcessEnv = process.env): Promise<ResetSummary> {
  if (env.DEMO_MODE !== '1') throw new DemoResetRefused('demo reset only runs when DEMO_MODE=1');
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db;
    await tx.execute(sql`select demo_reset()`);
    const loaded = await loadSampleData(tx, 'system:demo-reset');
    const { differenceCents } = await trialBalance(tx);
    if (differenceCents !== 0)
      throw new Error(`demo reset aborted: trial balance is ${differenceCents} cents`);
    const audit = await verifyAudit(tx);
    if (!audit.ok) throw new Error('demo reset aborted: audit chain failed verification');
    const rows = (await tx.execute(sql`select count(*)::int as n from audit_events`)) as unknown as {
      rows: { n: number }[];
    };
    return {
      auditEvents: rows.rows[0]?.n ?? 0,
      trialBalanceCents: differenceCents,
      reconcileMs: loaded.reconcile.ms,
    };
  });
}
