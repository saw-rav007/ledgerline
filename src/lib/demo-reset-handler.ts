import { timingSafeEqual } from 'node:crypto';
import type { Db } from '@/lib/db/types';
import { resetDemo } from '@/lib/demo-reset';

export async function handleDemoReset(
  env: NodeJS.ProcessEnv,
  headers: Headers,
  db: Db | (() => Promise<Db>),
) {
  if (env.DEMO_MODE !== '1') return { status: 403, body: { error: 'Demo reset is disabled' } };
  if (!env.DEMO_RESET_TOKEN) return { status: 503, body: { error: 'Demo reset is unavailable' } };

  const expected = Buffer.from(env.DEMO_RESET_TOKEN);
  const supplied = Buffer.from(headers.get('x-reset-token') ?? '');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return { status: 401, body: { error: 'Unauthorized' } };
  }

  const summary = await resetDemo(typeof db === 'function' ? await db() : db, env);
  return { status: 200, body: summary };
}
