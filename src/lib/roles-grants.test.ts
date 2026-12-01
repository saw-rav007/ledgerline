import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createTestDb } from '@/lib/db/client';
import { type Db } from '@/lib/db/types';
import { sql } from 'drizzle-orm';
import { resetDemo } from './demo-reset';

describe('demo app-role grants', () => {
  it('the restricted app role can run a full demo reset', async () => {
    const db = (await createTestDb()) as unknown as Db;
    await db.execute(sql`create role ledgerline_app nologin`);
    const grants = readFileSync('deploy/demo-grants.sql', 'utf8');
    for (const stmt of grants
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s && !s.split('\n').every((l) => l.startsWith('--')))) {
      await db.execute(sql.raw(stmt));
    }
    await db.execute(sql`set role ledgerline_app`);
    const out = await resetDemo(db, { ...process.env, DEMO_MODE: '1' });
    expect(out.trialBalanceCents).toBe(0);
    await expect(db.execute(sql`delete from journal_lines`)).rejects.toThrow();
  }, 180_000);
});
