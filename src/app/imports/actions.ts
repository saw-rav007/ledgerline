'use server';

import { revalidatePath } from 'next/cache';
import type { ImportResult } from '@/lib/ingest/import';
import { loadSampleData } from '@/lib/demo';
import { pageDb } from '../data';

type SampleState = { files: ImportResult[] } | { error: string } | null;

export async function loadSampleAction(): Promise<SampleState> {
  const db = await pageDb();
  try {
    const result = await loadSampleData(db, 'demo-user');
    for (const path of [
      '/imports',
      '/dashboard',
      '/deposits',
      '/remittances',
      '/claims',
      '/exceptions',
      '/ledger',
      '/audit',
    ]) {
      revalidatePath(path);
    }
    return { files: result.imports };
  } catch (error) {
    console.error('Sample data load failed', error);
    return { error: 'Sample loading or reconciliation failed. You can retry safely.' };
  }
}
