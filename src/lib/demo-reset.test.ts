import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { demoTamper, verifyAudit } from '@/lib/audit/store';
import { createTestDb } from '@/lib/db/client';
import { type Db, rowsOf } from '@/lib/db/types';
import { trialBalance } from '@/lib/ledger/journal';
import { tableCounts } from '@/lib/accuracy/evaluate';
import { DemoResetRefused, resetDemo } from './demo-reset';
import { loadSampleData } from './demo';

const on = { ...process.env, DEMO_MODE: '1' };

describe('demo reset', () => {
  it('refuses unless DEMO_MODE=1', async () => {
    const db = (await createTestDb()) as unknown as Db;
    await expect(resetDemo(db, { ...process.env, DEMO_MODE: '0' })).rejects.toBeInstanceOf(DemoResetRefused);
    await expect(resetDemo(db, { ...process.env, DEMO_MODE: undefined })).rejects.toBeInstanceOf(
      DemoResetRefused,
    );
  });

  it('wipes a tampered, drifted demo and reseeds a balanced, verifiable ledger identical to a fresh seed', async () => {
    const fresh = (await createTestDb()) as unknown as Db;
    await loadSampleData(fresh);
    const expected = await tableCounts(fresh);

    const db = (await createTestDb()) as unknown as Db;
    await loadSampleData(db);
    await demoTamper(db, 3, { tampered: true });
    expect((await verifyAudit(db)).ok).toBe(false);

    const summary = await resetDemo(db, on);
    expect(summary.trialBalanceCents).toBe(0);
    expect((await trialBalance(db)).differenceCents).toBe(0);
    expect((await verifyAudit(db)).ok).toBe(true);
    // Seed is deterministic (apart from timestamps): same row counts as a fresh seed.
    const after = await tableCounts(db);
    expect(after).toEqual(expected);
    const [seq] = rowsOf<{ min: number; max: number; n: number }>(
      await db.execute(
        sql`select min(seq)::int as min, max(seq)::int as max, count(*)::int as n from audit_events`,
      ),
    );
    expect(seq).toMatchObject({ min: 1 });
    expect(seq?.max).toBe(seq?.n);
  }, 180_000);

  it('rolls back to the previous data when the reseed fails', async () => {
    const db = (await createTestDb()) as unknown as Db;
    await loadSampleData(db);
    const before = await tableCounts(db);
    // Make the reseed's own audit append fail: a constraint nobody satisfies mid-transaction.
    await db.execute(sql`alter table audit_events add constraint reset_boom check (seq < 0) not valid`);
    await expect(resetDemo(db, on)).rejects.toThrow();
    await db.execute(sql`alter table audit_events drop constraint reset_boom`);
    expect(await tableCounts(db)).toEqual(before);
    expect((await verifyAudit(db)).ok).toBe(true);
    expect((await trialBalance(db)).differenceCents).toBe(0);
  }, 180_000);
});
