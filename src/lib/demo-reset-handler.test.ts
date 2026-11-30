import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { demoTamper, verifyAudit } from '@/lib/audit/store';
import { createTestDb } from '@/lib/db/client';
import { loadSampleData } from '@/lib/demo';
import { trialBalance } from '@/lib/ledger/journal';
import { handleDemoReset } from './demo-reset-handler';

const token = 'test-token';
const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', DEMO_MODE: '1', DEMO_RESET_TOKEN: token };
const validHeaders = new Headers({ 'x-reset-token': token });

describe('demo reset handler', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(async () => {
    await db?.$client.close();
  });

  it.each(['fake-token', 'short', ''])('returns 401 for an invalid token (%j)', async (token) => {
    const headers = new Headers({ 'x-reset-token': token });
    expect(await handleDemoReset(env, headers, db)).toMatchObject({ status: 401 });
  });

  it('returns 503 when the token is not configured', async () => {
    expect(await handleDemoReset({ ...env, DEMO_RESET_TOKEN: undefined }, validHeaders, db)).toMatchObject({
      status: 503,
    });
  });

  it('returns 403 when demo mode is disabled', async () => {
    expect(await handleDemoReset({ ...env, DEMO_MODE: '0' }, validHeaders, db)).toMatchObject({
      status: 403,
    });
  });

  it('reseeds a tampered demo with a valid audit trail and a balanced ledger', async () => {
    await loadSampleData(db);
    await demoTamper(db, 3, { tampered: true });
    expect((await verifyAudit(db)).ok).toBe(false);

    const result = await handleDemoReset(env, validHeaders, db);
    expect(result).toMatchObject({ status: 200, body: { trialBalanceCents: 0 } });
    expect((await verifyAudit(db)).ok).toBe(true);
    expect((await trialBalance(db)).differenceCents).toBe(0);
  }, 180_000);
});
