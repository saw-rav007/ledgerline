import { z } from 'zod';
import { parseCsv } from './csv';
import { sha256Hex } from './hash';
import { payerFromDescription } from './payers';
import { calendarDate, money, type QuarantinedRow } from './validation';

export const BANK_HEADER = ['date', 'amount', 'description', 'bank_ref'] as const;

const bankSchema = z.object({
  date: calendarDate,
  amount: money,
  description: z.string().trim().min(1).max(500),
  bank_ref: z.string().regex(/^[A-Za-z0-9-]{1,40}$/),
});

export type BankRow = {
  postedOn: string;
  amountCents: z.output<typeof money>;
  description: string;
  bankRef: string;
  traceNo: string | null;
  payerId: string | null;
  lineSha256: string;
  raw: string;
};

export function parseBankCsv(content: string): { rows: BankRow[]; quarantined: QuarantinedRow[] } {
  const { rows, quarantined } = parseCsv(content, BANK_HEADER, bankSchema);
  return {
    rows: rows.map(({ date: postedOn, amount: amountCents, description, bank_ref: bankRef, raw }) => ({
      postedOn,
      amountCents,
      description,
      bankRef,
      traceNo: /TRN\*1\*([A-Za-z0-9]+)\*/.exec(description)?.[1] ?? null,
      payerId: payerFromDescription(description),
      lineSha256: sha256Hex(`${postedOn}|${amountCents}|${bankRef}|${description}`),
      raw,
    })),
    quarantined,
  };
}
