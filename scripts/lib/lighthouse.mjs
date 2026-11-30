import { median } from './measure.mjs';

const pages = ['/', '/dashboard', '/exceptions', '/ledger'];
const runs = 5;

function readMetrics(lhr, pathname) {
  const script = lhr.audits['resource-summary']?.details?.items.find(
    (item) => item.resourceType === 'script',
  );
  const metrics = {
    performance: lhr.categories.performance?.score,
    accessibility: lhr.categories.accessibility?.score,
    bestPractices: lhr.categories['best-practices']?.score,
    seo: lhr.categories.seo?.score,
    lcpMs: lhr.audits['largest-contentful-paint']?.numericValue,
    cls: lhr.audits['cumulative-layout-shift']?.numericValue,
    tbtMs: lhr.audits['total-blocking-time']?.numericValue,
    ...(pathname === '/' && { jsKbGz: script?.transferSize / 1024 }),
  };
  for (const [name, value] of Object.entries(metrics)) {
    if (!Number.isFinite(value)) throw new Error(`Lighthouse did not report ${name}`);
  }
  return metrics;
}

export async function measureLighthouse(baseURL) {
  const { default: lighthouse } = await import('lighthouse');
  const { launch } = await import('chrome-launcher');
  const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const medians = new Map();

  for (const pathname of pages) {
    const url = new URL(pathname, baseURL).href;
    const chrome = await launch({
      chromePath,
      chromeFlags: ['--headless=new', '--no-first-run', '--disable-gpu'],
    });
    try {
      const samples = [];
      for (let run = 1; run <= runs; run++) {
        console.log(`  ${pathname} ${run}/${runs}`);
        // A run that fails to record a trace (NO_NAVSTART etc.) is retried, never skipped.
        let result;
        for (let attempt = 1; attempt <= 3; attempt++) {
          result = await lighthouse(url, { port: chrome.port, formFactor: 'mobile', logLevel: 'error' });
          if (result?.lhr && !result.lhr.runtimeError) break;
          console.log(`  retrying (${result?.lhr?.runtimeError?.code ?? 'no result'})`);
        }
        if (!result?.lhr) throw new Error('Lighthouse returned no result');
        if (result.lhr.runtimeError) throw new Error(result.lhr.runtimeError.message);
        samples.push(readMetrics(result.lhr, pathname));
      }
      medians.set(
        pathname,
        Object.fromEntries(
          Object.keys(samples[0]).map((name) => [name, median(samples.map((sample) => sample[name]))]),
        ),
      );
    } catch (error) {
      throw new Error(`${pathname}: ${error.message}`, { cause: error });
    } finally {
      await chrome.kill();
    }
  }

  const allPages = [...medians.values()];
  const score = (value) => Math.round(value * 100);
  const lowestScore = (name) => score(Math.min(...allPages.map((page) => page[name])));
  const highest = (name) => Math.max(...allPages.map((page) => page[name]));
  const mobile = {
    performance: lowestScore('performance'),
    accessibility: lowestScore('accessibility'),
    bestPractices: lowestScore('bestPractices'),
    seo: lowestScore('seo'),
    lcpMs: highest('lcpMs'),
    cls: highest('cls'),
    tbtMs: highest('tbtMs'),
    jsKbGz: Number(medians.get('/').jsKbGz.toFixed(1)),
  };
  const pageScores = pages
    .map((page) => {
      const { performance, accessibility } = medians.get(page);
      return `${page}:${score(performance)}/${score(accessibility)}`;
    })
    .join(', ');
  return { lighthouse: { runs, mobile }, pageScores };
}
