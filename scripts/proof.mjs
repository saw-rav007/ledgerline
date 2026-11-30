import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { domainMetrics } from './lib/domain.mjs';
import { checkHeaders, getPage, measureDashboard, waitForServer } from './lib/http.mjs';
import { measureLighthouse } from './lib/lighthouse.mjs';
import { run, start, stopServer } from './lib/process.mjs';

const baseURL = 'http://localhost:3102';
const pages = [
  '/',
  '/dashboard',
  '/imports',
  '/deposits',
  '/remittances',
  '/claims',
  '/exceptions',
  '/ledger',
  '/audit',
];
const tmp = 'proof/tmp';
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));

async function step(label, action) {
  console.log(`[proof] ${label}`);
  try {
    return await action();
  } catch (error) {
    throw new Error(`${label}: ${error.message}`, { cause: error });
  }
}

async function unitTests() {
  const output = `${tmp}/vitest.json`;
  await run('npx', ['vitest', 'run', '--coverage', '--reporter=json', `--outputFile=${output}`]);
  const { numTotalTests, numPassedTests, numFailedTests } = await readJson(output);
  const coverage = await readJson('coverage/coverage-summary.json');
  return {
    unit: numTotalTests,
    passed: numPassedTests,
    failed: numFailedTests,
    coverageLines: coverage.total.lines.pct,
  };
}

async function e2eTests() {
  const output = `${tmp}/e2e.json`;
  await run('npx', ['playwright', 'test', '--reporter=json'], {
    env: { ...process.env, PLAYWRIGHT_BASE_URL: baseURL, PLAYWRIGHT_JSON_OUTPUT_FILE: output },
  });
  const { stats } = await readJson(output);
  const passed = stats.expected + stats.flaky;
  const failed = stats.unexpected;
  return { e2e: passed + failed + stats.skipped, passed, failed };
}

async function npmAudit() {
  const stdout = await run('npm', ['audit', '--omit=dev', '--json'], { capture: true, allowFailure: true });
  const audit = JSON.parse(stdout);
  const { high, critical } = audit.metadata?.vulnerabilities ?? {};
  if (!Number.isInteger(high) || !Number.isInteger(critical)) {
    throw new Error(audit.error?.summary ?? 'npm audit did not report high and critical counts');
  }
  return high + critical;
}

async function main() {
  const { commit, dirty } = await step('Record Git revision and worktree status', async () => {
    const capture = { capture: true };
    const commit = (await run('git', ['rev-parse', '--short', 'HEAD'], capture)).trim();
    const dirty = Boolean((await run('git', ['status', '--porcelain'], capture)).trim());
    return { commit, dirty };
  });
  await step('Create proof temporary directory', () => mkdir(tmp, { recursive: true }));
  const unit = await step('Run Vitest with coverage', unitTests);
  const accuracy = await step('Measure reconciliation accuracy', async () => {
    const output = `${tmp}/accuracy.json`;
    await run(process.execPath, ['--import', 'tsx', 'scripts/accuracy.mjs', '--json', output]);
    return readJson(output);
  });

  const env = {
    ...process.env,
    DATABASE_URL: '',
    PGLITE_DIR: '.data/proof',
    DEMO_MODE: '1',
    NEXT_TELEMETRY_DISABLED: '1',
  };
  await step('Reset the proof database and build Next.js', async () => {
    await rm('.data/proof', { recursive: true, force: true });
    await run('npx', ['next', 'build'], { env });
  });

  let measurements;
  let server;
  try {
    await step('Start Next.js and wait for the seeded homepage', async () => {
      server = start('npx', ['next', 'start', '-p', '3102'], {
        env,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'inherit', 'inherit'],
      });
      await waitForServer(baseURL, server);
    });
    await step('Warm all nine pages', async () => {
      for (const page of pages) await getPage(baseURL, page);
    });
    const dashboard = await step('Measure 30 dashboard requests', () => measureDashboard(baseURL));
    console.log(`  p50 ${dashboard.p50.toFixed(2)} ms, p95 ${dashboard.p95.toFixed(2)} ms`);
    const { headers, csp } = await step('Check production security headers and CSP', () =>
      checkHeaders(baseURL),
    );
    const { lighthouse, pageScores } = await step('Run mobile Lighthouse on four pages', () =>
      measureLighthouse(baseURL),
    );
    console.log(`  ${pageScores}`);
    const e2e = await step('Run Playwright against the proof server', e2eTests);
    const npmAuditHighCritical = await step('Run npm audit for production dependencies', npmAudit);

    measurements = {
      dashboard,
      pageScores,
      lighthouse,
      tests: {
        unit: unit.unit,
        e2e: e2e.e2e,
        passed: unit.passed + e2e.passed,
        failed: unit.failed + e2e.failed,
        coverageLines: unit.coverageLines,
      },
      security: { headers, csp, npmAuditHighCritical, semgrepFindings: null },
    };
  } finally {
    if (server) await step('Stop the Next.js server', () => stopServer(server));
  }

  await step('Write proof/proof.json', async () => {
    const { tests, lighthouse, security, dashboard, pageScores } = measurements;
    const groundTruth = await readJson('fixtures/ground-truth.json');
    const note =
      'local production build (next start) on the dev laptop; Lighthouse 12.6.0 simulated mobile, ' +
      'median of 5 per page, worst page reported; PGlite (embedded Postgres) database; synthetic data';
    const proof = {
      showcase: 'ledgerline',
      version: 1,
      generatedAt: new Date().toISOString(),
      commit,
      environment: {
        node: process.version,
        os: `${os.type()} ${os.release()} ${os.arch()}`,
        cpu: os.cpus()[0]?.model ?? 'Unavailable',
        note: dirty ? `${note}; worktree was dirty at the start of the run` : note,
      },
      tests,
      lighthouse,
      security,
      domain: domainMetrics(accuracy, groundTruth, dashboard, pageScores),
    };
    await writeFile('proof/proof.json', `${JSON.stringify(proof, null, 2)}\n`);
  });
  await step('Validate proof/proof.json', () => run(process.execPath, ['../_tools/validate-proof.mjs']));
}

try {
  await main();
} catch (error) {
  console.error(`[proof] Failed: ${error.message}`);
  process.exitCode = 1;
}
