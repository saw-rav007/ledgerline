import { z } from 'zod';
import { MoneyError, parseMoney } from '@/lib/money';

export class IngestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IngestError';
  }
}

export type QuarantinedRow = { lineNo: number; reason: string; raw: string };

export const calendarDate = z.iso.date().refine((date) => !date.startsWith('0000'), 'Invalid calendar year');

export const money = z.string().transform((raw, ctx) => {
  try {
    return parseMoney(raw);
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error;
    ctx.addIssue({ code: 'custom', message: error.message });
    return z.NEVER;
  }
});

export function validationReason(error: z.ZodError): string {
  return error.issues
    .map(({ path, message }) => (path.length ? `${path.join('.')}: ${message}` : message))
    .join('; ');
}
