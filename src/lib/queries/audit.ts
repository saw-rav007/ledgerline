import { desc, eq } from 'drizzle-orm';
import { auditHead } from '@/lib/audit/store';
import { auditEvents } from '@/lib/db/schema';
import type { Db } from '@/lib/db/types';
import { PAGE_LIMIT, pageOffset, paginate } from './pagination';

export { auditHead };

export async function listAudit(db: Db, page = 1) {
  return paginate(
    await db
      .select()
      .from(auditEvents)
      .orderBy(desc(auditEvents.seq))
      .limit(PAGE_LIMIT)
      .offset(pageOffset(page)),
  );
}

export async function auditEvent(db: Db, seq: number) {
  const [event] = await db.select().from(auditEvents).where(eq(auditEvents.seq, seq));
  return event;
}
