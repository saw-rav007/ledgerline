import { getDb } from '@/lib/db/client';
import { handleDemoReset } from '@/lib/demo-reset-handler';

export default async function runDemoReset(request: Request) {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  }

  try {
    const { status, body } = await handleDemoReset(process.env, request.headers, getDb);
    if (status === 200) console.info('Demo reset completed', body);
    return Response.json(body, { status });
  } catch {
    throw new Error('Demo reset failed');
  }
}
