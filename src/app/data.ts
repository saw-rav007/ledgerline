import { getDb } from '@/lib/db/client';
import type { Db } from '@/lib/db/types';
import { ensureDemoData } from '@/lib/demo';

export async function pageDb() {
  const db = (await getDb()) as unknown as Db;
  await ensureDemoData(db);
  return db;
}
