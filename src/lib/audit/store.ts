/**
 * Audit chain persistence. [lead]
 * appendAudit() must be called inside the same transaction as the business change it records.
 * It takes a transaction-scoped advisory lock so seq is gapless and the chain is linear.
 */
import { asc, desc, gt, sql } from 'drizzle-orm';
import { auditEvents } from '@/lib/db/schema/audit';
import { type Db } from '@/lib/db/types';
import {
  type Anchor,
  type AuditRow,
  GENESIS,
  type Json,
  type VerifyResult,
  sealEvent,
  verifyChain,
} from './chain';

const AUDIT_LOCK = 7_243_001;

export async function appendAudit(
  db: Db,
  event: { actor: string; action: string; payload: Json; at?: Date },
): Promise<AuditRow> {
  await db.execute(sql`select pg_advisory_xact_lock(${AUDIT_LOCK})`);
  const [last] = await db
    .select({ seq: auditEvents.seq, hash: auditEvents.hash })
    .from(auditEvents)
    .orderBy(desc(auditEvents.seq))
    .limit(1);
  // ms precision so the timestamp round-trips through timestamptz exactly
  const at = new Date(Math.floor((event.at ?? new Date()).getTime()));
  const row = sealEvent(last?.hash ?? GENESIS, {
    seq: (last?.seq ?? 0) + 1,
    at,
    actor: event.actor,
    action: event.action,
    payload: event.payload,
  });
  await db.insert(auditEvents).values(row);
  return row;
}

/** Stream the chain in seq order, page by page. */
export async function* streamAudit(db: Db, pageSize = 2000): AsyncGenerator<AuditRow> {
  let after = 0;
  for (;;) {
    const page = await db
      .select()
      .from(auditEvents)
      .where(gt(auditEvents.seq, after))
      .orderBy(asc(auditEvents.seq))
      .limit(pageSize);
    for (const r of page) yield { ...r, payload: r.payload as Json };
    if (page.length < pageSize) return;
    after = page[page.length - 1]!.seq;
  }
}

export async function verifyAudit(db: Db, anchor?: Anchor): Promise<VerifyResult> {
  const rows: AuditRow[] = [];
  for await (const r of streamAudit(db)) rows.push(r);
  return verifyChain(rows, anchor);
}

export async function auditHead(db: Db): Promise<Anchor | null> {
  const [last] = await db.select().from(auditEvents).orderBy(desc(auditEvents.seq)).limit(1);
  return last ? { seq: last.seq, hash: Buffer.from(last.hash).toString('hex') } : null;
}

/**
 * DEMO_MODE only: edit one stored payload without re-hashing (via the privileged SQL function),
 * so the UI can show the verifier pointing at the break. Calling it again with the original
 * payload restores the chain.
 */
export async function demoTamper(db: Db, seq: number, payload: Json): Promise<void> {
  if (process.env.DEMO_MODE === '0') throw new Error('tamper demo is disabled outside DEMO_MODE');
  await db.execute(sql`select demo_tamper_audit_event(${seq}, ${JSON.stringify(payload)}::jsonb)`);
}
