/**
 * Exception persistence. Ids are derived from the exception's stable key, so re-running
 * detection is idempotent (upsert keeps status / resolution untouched).
 */
import { createHash } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { exceptions } from '@/lib/db/schema/matching';
import { type Db } from '@/lib/db/types';
import type { ExceptionDraft } from '@/lib/match/types';

/** Deterministic UUID (v8 layout) from a string key. */
export function idFromKey(key: string): string {
  const h = createHash('sha256').update(key).digest('hex');
  const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export interface SyncResult {
  opened: number;
  autoResolved: number;
}

/**
 * Upsert the current set of detected exceptions. Open exceptions of the given types that are no
 * longer detected (e.g. a late ERA arrived and the deposit matched) are marked resolved, with
 * `resolvedByEntry` set by the caller when an entry did the work.
 */
export async function syncExceptions(
  db: Db,
  drafts: ExceptionDraft[],
  resolvedBy: Map<string, string | null> = new Map(),
): Promise<SyncResult> {
  const rows = drafts.map((d) => ({
    id: idFromKey(d.key),
    type: d.type,
    amountCents: d.amountCents,
    refs: { key: d.key, ...d.refs },
    suggestion: d.suggestion,
  }));
  const ids = new Set(rows.map((r) => r.id));
  let opened = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const res = await db
      .insert(exceptions)
      .values(rows.slice(i, i + 500))
      .onConflictDoUpdate({
        target: exceptions.id,
        // keep status/resolution; refresh evidence so suggestions reflect the latest data
        set: {
          suggestion: sql`excluded.suggestion`,
          refs: sql`excluded.refs`,
          amountCents: sql`excluded.amount_cents`,
        },
        setWhere: sql`${exceptions.status} = 'open'`,
      })
      .returning({ id: exceptions.id, createdAt: exceptions.createdAt });
    opened += res.length;
  }
  const open = await db
    .select({ id: exceptions.id, refs: exceptions.refs })
    .from(exceptions)
    .where(eq(exceptions.status, 'open'));
  const stale = open.filter(
    (o) => !ids.has(o.id) && !String((o.refs as { key?: string }).key ?? '').startsWith('manual:'),
  );
  for (const s of stale) {
    await db
      .update(exceptions)
      .set({ status: 'resolved', resolvedAt: new Date(), resolvedByEntry: resolvedBy.get(s.id) ?? null })
      .where(and(eq(exceptions.id, s.id), eq(exceptions.status, 'open')));
  }
  return { opened, autoResolved: stale.length };
}

export async function getExceptions(db: Db, ids: string[]) {
  if (ids.length === 0) return [];
  return db.select().from(exceptions).where(inArray(exceptions.id, ids));
}
