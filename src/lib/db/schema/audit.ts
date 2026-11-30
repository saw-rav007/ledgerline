/**
 * Hash-chained audit log. [lead]
 * hash = SHA-256(prev_hash || canonical_json({seq, at, actor, action, payload})).
 * seq is assigned by the writer (gapless, under an advisory lock), so a gap means a deletion.
 * Append-only by trigger (see drizzle/*_ledger_triggers.sql).
 */
import { bigint, customType, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => 'bytea',
  fromDriver: (v) => (v instanceof Uint8Array ? v : new Uint8Array(v as ArrayBuffer)),
});

export const auditEvents = pgTable('audit_events', {
  seq: bigint('seq', { mode: 'number' }).primaryKey(),
  at: timestamp('at', { withTimezone: true, mode: 'date' }).notNull(),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  payload: jsonb('payload').notNull(),
  prevHash: bytea('prev_hash').notNull(),
  hash: bytea('hash').notNull().unique(),
});
