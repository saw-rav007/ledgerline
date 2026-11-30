import { z } from 'zod';
import { parseCsv } from './csv';
import { sha256Hex } from './hash';
import { PAYERS } from './payers';
import { calendarDate, money, type QuarantinedRow } from './validation';

export const CHARGES_HEADER = ['claim_id', 'patient_token', 'dos', 'cpt', 'billed', 'payer_id'] as const;

const chargesSchema = z.object({
  claim_id: z.string().regex(/^[A-Z0-9]{4,20}$/),
  patient_token: z.string().regex(/^[A-Z0-9]{4,20}$/),
  dos: calendarDate,
  cpt: z.string().regex(/^\d{5}$/),
  billed: money.refine((amount) => amount > 0, 'Billed amount must be positive'),
  payer_id: z.enum(PAYERS.map(({ id }) => id)),
});

export type ChargeRow = {
  claimId: string;
  patientToken: string;
  dos: string;
  cpt: string;
  billedCents: z.output<typeof money>;
  payerId: string;
  lineSha256: string;
  lineNo: number;
  raw: string;
};

export function parseChargesCsv(content: string): { rows: ChargeRow[]; quarantined: QuarantinedRow[] } {
  const { rows, quarantined } = parseCsv(content, CHARGES_HEADER, chargesSchema);
  return {
    rows: rows.map(
      ({
        claim_id: claimId,
        patient_token: patientToken,
        dos,
        cpt,
        billed: billedCents,
        payer_id: payerId,
        lineNo,
        raw,
      }) => ({
        claimId,
        patientToken,
        dos,
        cpt,
        billedCents,
        payerId,
        lineSha256: sha256Hex(`${claimId}|${patientToken}|${dos}|${cpt}|${billedCents}|${payerId}`),
        lineNo,
        raw,
      }),
    ),
    quarantined,
  };
}
