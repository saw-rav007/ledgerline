export const config = { schedule: '0 3 * * *' };

export default async function scheduleDemoReset() {
  const { DEMO_MODE, DEMO_RESET_TOKEN, URL } = process.env;
  if (DEMO_MODE !== '1' || !DEMO_RESET_TOKEN) return;
  if (!URL) throw new Error('Netlify site URL is unavailable');

  const response = await fetch(`${URL}/.netlify/functions/demo-reset-background`, {
    method: 'POST',
    headers: { 'x-reset-token': DEMO_RESET_TOKEN },
    redirect: 'error',
    signal: AbortSignal.timeout(25_000),
  });
  if (response.status !== 202) throw new Error(`Demo reset dispatch failed (${response.status})`);
}
