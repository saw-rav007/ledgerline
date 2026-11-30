import { tableCounts } from '../src/lib/accuracy/evaluate.ts';
import { getDb } from '../src/lib/db/client.ts';
import { resetDemo } from '../src/lib/demo-reset.ts';

async function main() {
  const db = await getDb();
  try {
    const summary = await resetDemo(db);
    console.log('Demo reset completed', summary);
    console.table(await tableCounts(db));
  } finally {
    await db.$client.end();
  }
}

if (process.env.DEMO_MODE !== '1') {
  console.error('seed:db requires DEMO_MODE=1');
  process.exitCode = 1;
} else if (!process.env.DATABASE_URL?.trim()) {
  console.error('seed:db requires DATABASE_URL');
  process.exitCode = 1;
} else {
  try {
    await main();
  } catch {
    // Keep errors from the database driver out of CLI output, where credentials could leak.
    console.error('Demo seed failed. Check that DATABASE_URL targets a migrated demo database.');
    process.exitCode = 1;
  }
}
