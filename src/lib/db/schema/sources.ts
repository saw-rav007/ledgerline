import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

export const importSources = ['bank', 'remit', 'charges'] as const;
export type ImportSource = (typeof importSources)[number];

export const importFiles = pgTable(
  'import_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    source: text('source', { enum: importSources }).notNull(),
    fileSha256: text('file_sha256').notNull().unique(),
    filename: text('filename').notNull(),
    importedAt: timestamp('imported_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    rowsTotal: integer('rows_total').notNull(),
    rowsOk: integer('rows_ok').notNull(),
    rowsQuarantined: integer('rows_quarantined').notNull(),
  },
  (t) => [check('import_files_source_check', sql`${t.source} in ('bank','remit','charges')`)],
);

export const bankLines = pgTable(
  'bank_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => importFiles.id),
    lineSha256: text('line_sha256').notNull().unique(),
    postedOn: date('posted_on', { mode: 'string' }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    traceNo: text('trace_no'),
    payerId: text('payer_id'),
    bankRef: text('bank_ref').notNull(),
    description: text('description').notNull(),
    raw: text('raw').notNull(),
  },
  (t) => [
    index('bank_lines_trace_no_idx').on(t.traceNo),
    index('bank_lines_amount_cents_posted_on_idx').on(t.amountCents, t.postedOn),
  ],
);

export const remits = pgTable(
  'remits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => importFiles.id),
    traceNo: text('trace_no').notNull().unique(),
    payerId: text('payer_id').notNull(),
    paidTotalCents: bigint('paid_total_cents', { mode: 'number' }).notNull(),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
  },
  (t) => [index('remits_payer_id_paid_on_idx').on(t.payerId, t.paidOn)],
);

export const remitClaims = pgTable(
  'remit_claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    remitId: uuid('remit_id')
      .notNull()
      .references(() => remits.id),
    clpIndex: integer('clp_index').notNull(),
    claimId: text('claim_id').notNull(),
    statusCode: text('status_code').notNull(),
    billedCents: bigint('billed_cents', { mode: 'number' }).notNull(),
    paidCents: bigint('paid_cents', { mode: 'number' }).notNull(),
    patientRespCents: bigint('patient_resp_cents', { mode: 'number' }).notNull(),
    patientToken: text('patient_token'),
    dos: date('dos', { mode: 'string' }),
    cpt: text('cpt'),
  },
  (t) => [
    unique('remit_claims_remit_id_clp_index_unique').on(t.remitId, t.clpIndex),
    index('remit_claims_claim_id_idx').on(t.claimId),
  ],
);

export const remitAdjustments = pgTable('remit_adjustments', {
  id: uuid('id').primaryKey().defaultRandom(),
  remitClaimId: uuid('remit_claim_id')
    .notNull()
    .references(() => remitClaims.id),
  groupCode: text('group_code').notNull(),
  reasonCode: text('reason_code').notNull(),
  amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
});

export const remitPlb = pgTable(
  'remit_plb',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    remitId: uuid('remit_id')
      .notNull()
      .references(() => remits.id),
    plbIndex: integer('plb_index').notNull(),
    reason: text('reason').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    refClaimId: text('ref_claim_id'),
  },
  (t) => [unique('remit_plb_remit_id_plb_index_unique').on(t.remitId, t.plbIndex)],
);

export const charges = pgTable(
  'charges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    fileId: uuid('file_id')
      .notNull()
      .references(() => importFiles.id),
    lineSha256: text('line_sha256').notNull().unique(),
    claimId: text('claim_id').notNull().unique(),
    patientToken: text('patient_token').notNull(),
    dos: date('dos', { mode: 'string' }).notNull(),
    cpt: text('cpt').notNull(),
    billedCents: bigint('billed_cents', { mode: 'number' }).notNull(),
    payerId: text('payer_id').notNull(),
  },
  (t) => [index('charges_patient_token_dos_cpt_idx').on(t.patientToken, t.dos, t.cpt)],
);

export const quarantine = pgTable('quarantine', {
  id: uuid('id').primaryKey().defaultRandom(),
  fileId: uuid('file_id')
    .notNull()
    .references(() => importFiles.id),
  lineNo: integer('line_no').notNull(),
  reason: text('reason').notNull(),
  raw: text('raw').notNull(),
});

export type ImportFile = typeof importFiles.$inferSelect;
export type BankLine = typeof bankLines.$inferSelect;
export type Remit = typeof remits.$inferSelect;
export type RemitClaim = typeof remitClaims.$inferSelect;
export type RemitAdjustment = typeof remitAdjustments.$inferSelect;
export type RemitPlb = typeof remitPlb.$inferSelect;
export type Charge = typeof charges.$inferSelect;
export type Quarantine = typeof quarantine.$inferSelect;
