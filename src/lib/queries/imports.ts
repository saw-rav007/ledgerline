import { desc, eq } from 'drizzle-orm';
import { importFiles, quarantine } from '@/lib/db/schema';
import type { Db } from '@/lib/db/types';
import { listImports } from '@/lib/ingest/import';
import { PAGE_LIMIT, pageOffset, paginate } from './pagination';

export async function importHistory(db: Db, page = 1) {
  const files = await listImports(db);
  const start = pageOffset(page);
  return paginate(files.slice(start, start + PAGE_LIMIT));
}

export async function importByHash(db: Db, hash: string) {
  const [file] = await db.select().from(importFiles).where(eq(importFiles.fileSha256, hash));
  return file;
}

export async function latestQuarantine(db: Db) {
  return db
    .select({
      id: quarantine.id,
      filename: importFiles.filename,
      line: quarantine.lineNo,
      reason: quarantine.reason,
    })
    .from(quarantine)
    .innerJoin(importFiles, eq(importFiles.id, quarantine.fileId))
    .orderBy(desc(importFiles.importedAt), desc(importFiles.id), desc(quarantine.lineNo), desc(quarantine.id))
    .limit(50);
}
