/**
 * Double-entry ledger tables. [lead]
 *
 * DB invariants (see drizzle/*_ledger_triggers.sql):
 *  - every journal entry balances (Σdebit = Σcredit) and has ≥ 2 lines, checked by
 *    DEFERRABLE INITIALLY DEFERRED constraint triggers at commit;
 *  - journal_entries / journal_lines are append-only: UPDATE, DELETE, TRUNCATE raise;
 *  - each line has exactly one non-zero side, both sides ≥ 0 (CHECK).
 * Money is bigint cents, read back as JS numbers (safe-integer checked by money.ts).
 */
import { sql } from 'drizzle-orm';
import { bigint, bigserial, check, date, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const accountTypes = ['asset', 'liability', 'revenue', 'contra_revenue', 'expense'] as const;
export type AccountType = (typeof accountTypes)[number];

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    type: text('type', { enum: accountTypes }).notNull(),
  },
  (t) => [
    check(
      'accounts_type_check',
      sql`${t.type} in ('asset','liability','revenue','contra_revenue','expense')`,
    ),
  ],
);

export const entryKinds = [
  'charge',
  'remit_claim',
  'remit_reversal',
  'remit_unknown_claim',
  'plb_recoupment',
  'deposit',
  'deposit_suspense',
  'suspense_reclass',
  'resolve',
] as const;
export type EntryKind = (typeof entryKinds)[number];

export const journalEntries = pgTable(
  'journal_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    seq: bigserial('seq', { mode: 'number' }).notNull().unique(),
    occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
    kind: text('kind', { enum: entryKinds }).notNull(),
    sourceRef: text('source_ref').notNull(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    memo: text('memo').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('journal_entries_source_ref_idx').on(t.sourceRef),
    index('journal_entries_kind_idx').on(t.kind),
  ],
);

export const journalLines = pgTable(
  'journal_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => journalEntries.id),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    debitCents: bigint('debit_cents', { mode: 'number' }).notNull().default(0),
    creditCents: bigint('credit_cents', { mode: 'number' }).notNull().default(0),
  },
  (t) => [
    check(
      'journal_lines_one_side_check',
      sql`${t.debitCents} >= 0 and ${t.creditCents} >= 0 and ((${t.debitCents} = 0) <> (${t.creditCents} = 0))`,
    ),
    index('journal_lines_entry_idx').on(t.entryId),
    index('journal_lines_account_idx').on(t.accountId),
  ],
);
