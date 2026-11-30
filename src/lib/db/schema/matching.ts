import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { journalEntries } from './ledger';

export const matchKinds = ['deposit_remit', 'remit_claim_charge'] as const;
export type MatchKind = (typeof matchKinds)[number];

export const matches = pgTable(
  'matches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind', { enum: matchKinds }).notNull(),
    leftId: uuid('left_id').notNull(),
    rightId: uuid('right_id').notNull(),
    score: integer('score').notNull(),
    method: text('method').notNull(),
    components: jsonb('components').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    check('matches_kind_check', sql`${t.kind} in ('deposit_remit','remit_claim_charge')`),
    check('matches_score_check', sql`${t.score} between 0 and 10000`),
    unique('matches_kind_left_id_right_id_unique').on(t.kind, t.leftId, t.rightId),
    index('matches_kind_right_id_idx').on(t.kind, t.rightId),
  ],
);

export const exceptionTypes = [
  'UNMATCHED_DEPOSIT',
  'UNMATCHED_REMIT',
  'AMOUNT_MISMATCH',
  'UNKNOWN_CLAIM',
  'DUPLICATE_PAYMENT',
  'RECOUPMENT',
  'AMBIGUOUS_MATCH',
] as const;
export type ExceptionType = (typeof exceptionTypes)[number];

export const exceptionStatuses = ['open', 'resolved', 'ignored'] as const;
export type ExceptionStatus = (typeof exceptionStatuses)[number];

export const exceptions = pgTable(
  'exceptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    type: text('type', { enum: exceptionTypes }).notNull(),
    status: text('status', { enum: exceptionStatuses }).notNull().default('open'),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    refs: jsonb('refs').notNull(),
    suggestion: jsonb('suggestion').notNull().default([]),
    resolvedByEntry: uuid('resolved_by_entry').references(() => journalEntries.id),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true, mode: 'date' }),
  },
  (t) => [
    check(
      'exceptions_type_check',
      sql`${t.type} in ('UNMATCHED_DEPOSIT','UNMATCHED_REMIT','AMOUNT_MISMATCH','UNKNOWN_CLAIM','DUPLICATE_PAYMENT','RECOUPMENT','AMBIGUOUS_MATCH')`,
    ),
    check('exceptions_status_check', sql`${t.status} in ('open','resolved','ignored')`),
    index('exceptions_status_type_idx').on(t.status, t.type),
  ],
);

export type Match = typeof matches.$inferSelect;
export type Exception = typeof exceptions.$inferSelect;
