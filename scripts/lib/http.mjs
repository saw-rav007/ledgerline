import { setTimeout as delay } from 'node:timers/promises';
import { median } from './measure.mjs';

export async function getPage(baseURL, pathname, timeout = 120_000) {
  const response = await fetch(new URL(pathname, baseURL), {
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout),
  });
  await response.arrayBuffer();
  if (response.status !== 200) throw new Error(`GET ${pathname} returned HTTP ${response.status}`);
  return response.headers;
}

export async function waitForServer(baseURL, child) {
  const deadline = performance.now() + 120_000;
  let serverError;
  let lastError;
  child.on('error', (error) => {
    serverError = error;
  });
  while (performance.now() < deadline) {
    if (serverError) throw serverError;
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Next server exited with ${child.signalCode ?? `code ${child.exitCode}`}`);
    }
    try {
      await getPage(baseURL, '/', Math.max(1, Math.ceil(deadline - performance.now())));
      return;
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting 120 s for ${baseURL}: ${lastError?.message}`);
}

export async function measureDashboard(baseURL) {
  const samples = [];
  for (let request = 0; request < 30; request++) {
    const start = performance.now();
    await getPage(baseURL, '/dashboard');
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return { p50: median(samples), p95: samples[Math.ceil(samples.length * 0.95) - 1] };
}

export async function checkHeaders(baseURL) {
  const response = await getPage(baseURL, '/');
  const names = [
    'content-security-policy',
    'strict-transport-security',
    'x-content-type-options',
    'referrer-policy',
    'permissions-policy',
    'x-frame-options',
    'cross-origin-opener-policy',
  ];
  const headers = Object.fromEntries(names.map((name) => [name, Boolean(response.get(name)?.trim())]));
  const missing = names.filter((name) => !headers[name]);
  if (missing.length) throw new Error(`Missing security headers: ${missing.join(', ')}`);

  const policy = response.get('content-security-policy');
  const directives = policy.split(';').map((directive) => directive.trim().split(/\s+/));
  const script = directives.find(([name]) => name.toLowerCase() === 'script-src');
  const frame = directives.find(([name]) => name.toLowerCase() === 'frame-ancestors');
  if (!script || script.some((source) => source.toLowerCase() === "'unsafe-inline'")) {
    throw new Error("CSP must have script-src without 'unsafe-inline'");
  }
  if (frame?.length !== 2 || frame[1].toLowerCase() !== "'none'") {
    throw new Error("CSP must have frame-ancestors 'none'");
  }
  return { headers, csp: policy.replace(/'nonce-[^']+'/gi, "'nonce-<random>'") };
}
