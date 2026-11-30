import { sql } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { createTestDb } from '@/lib/db/client';

test('runs a query in an in-memory database', async () => {
  const db = await createTestDb();

  try {
    const result = await db.execute<{ value: number }>(sql`select 1 as value`);
    expect(result.rows).toEqual([{ value: 1 }]);
  } finally {
    await db.$client.close();
  }
});
