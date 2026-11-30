import { z } from 'zod';
import { calendarDate, IngestError, money, type QuarantinedRow, validationReason } from './validation';

const compactDate = z
  .string()
  .regex(/^\d{8}$/)
  .transform((date) => `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`)
  .pipe(calendarDate);

const adjustmentSchema = z.object({
  groupCode: z.string().regex(/^[A-Z]{2}$/),
  reasonCode: z.string().regex(/^[A-Z0-9]+$/),
  amountCents: money,
});

const claimSchema = z.object({
  clpIndex: z.int().nonnegative(),
  claimId: z.string().min(1),
  statusCode: z.string().regex(/^\d+$/),
  billedCents: money,
  paidCents: money,
  patientRespCents: money,
  patientToken: z.string().min(1).nullable(),
  dos: compactDate.nullable(),
  cpt: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(),
  adjustments: z.array(adjustmentSchema),
});

const plbSchema = z.object({
  plbIndex: z.int().nonnegative(),
  reason: z.string().min(1),
  refClaimId: z.string().min(1).nullable(),
  amountCents: money,
});

const eraSchema = z.object({
  traceNo: z.string().min(1),
  payerTaxId: z.string().min(1),
  payerId: z.string().min(1),
  paidTotalCents: money,
  paidOn: compactDate,
  claims: z.array(claimSchema),
  plbs: z.array(plbSchema),
});

export type EraRow = z.output<typeof eraSchema>;

type Segment = string[];
type ClaimInput = z.input<typeof claimSchema>;
type PlbInput = z.input<typeof plbSchema>;
type AdjustmentInput = z.input<typeof adjustmentSchema>;

function parseAdjustments([, groupCode = '', ...values]: Segment): AdjustmentInput[] {
  const pairs: AdjustmentInput[] = [];
  for (let i = 0; i < values.length; i += 2) {
    pairs.push({ groupCode, reasonCode: values[i] ?? '', amountCents: values[i + 1] ?? '' });
  }
  if (pairs.length && pairs.every((pair) => adjustmentSchema.safeParse(pair).success)) return pairs;

  // 835-lite omits quantities. Also accept explicit CAS quantity slots when present.
  const triplets: AdjustmentInput[] = [];
  for (let i = 0; i < values.length; i += 3) {
    const quantity = values[i + 2];
    if (quantity && !/^-?\d+$|^-?\d+\.\d+$/.test(quantity)) throw new IngestError('Invalid CAS quantity');
    triplets.push({ groupCode, reasonCode: values[i] ?? '', amountCents: values[i + 1] ?? '' });
  }
  if (!triplets.length || values.length % 3 === 1) throw new IngestError('Invalid CAS reason/amount pairs');
  return triplets;
}

function readEra(segments: Segment[]): EraRow {
  const st = segments[0];
  const se = segments.at(-1);
  if (st?.[1] !== '835' || !st[2]) throw new IngestError('Invalid ST segment');
  if (!se?.[1] || !/^\d+$/.test(se[1]) || parseInt(se[1], 10) !== segments.length) {
    throw new IngestError(`SE segment count must be ${segments.length}`);
  }
  if (se[2] !== st[2]) throw new IngestError('SE control number does not match ST');

  const claims: ClaimInput[] = [];
  const plbs: PlbInput[] = [];
  let bprDate: string | undefined;
  let dtmDate: string | undefined;
  let paidTotalCents: string | undefined;
  let traceNo: string | undefined;
  let payerTaxId: string | undefined;
  let payerId: string | undefined;

  for (const segment of segments) {
    const [tag, qualifier, value] = segment;
    const claim = claims.at(-1);
    switch (tag) {
      case 'BPR':
        paidTotalCents = value;
        bprDate = segment[16];
        break;
      case 'TRN':
        traceNo = value;
        payerTaxId = segment[3];
        break;
      case 'N1':
        if (qualifier === 'PR' && segment[3] === 'XV') payerId = segment[4];
        break;
      case 'CLP':
        claims.push({
          clpIndex: claims.length,
          claimId: qualifier ?? '',
          statusCode: value ?? '',
          billedCents: segment[3] ?? '',
          paidCents: segment[4] ?? '',
          patientRespCents: segment[5] ?? '',
          patientToken: null,
          dos: null,
          cpt: null,
          adjustments: [],
        });
        break;
      case 'NM1':
        if (qualifier !== 'QC') break;
        if (!claim) throw new IngestError('NM1*QC without a CLP segment');
        const qualifierIndex = segment.indexOf('MI', 3);
        claim.patientToken = qualifierIndex === -1 ? '' : (segment[qualifierIndex + 1] ?? '');
        break;
      case 'DTM':
        if (qualifier === '405') dtmDate = value ?? '';
        if (qualifier === '232') {
          if (!claim) throw new IngestError('DTM*232 without a CLP segment');
          claim.dos = value ?? '';
        }
        break;
      case 'SVC':
        if (!claim) throw new IngestError('SVC without a CLP segment');
        claim.cpt = qualifier?.startsWith('HC:') ? (qualifier.split(':')[1] ?? '') : '';
        break;
      case 'CAS':
        if (!claim) throw new IngestError('CAS without a CLP segment');
        claim.adjustments.push(...parseAdjustments(segment));
        break;
      case 'PLB':
        if (segment.length < 5 || segment.length % 2 !== 1) {
          throw new IngestError('Invalid PLB reason/amount pairs');
        }
        for (let i = 3; i < segment.length; i += 2) {
          const [reason = '', refClaimId] = segment[i]!.split(':', 2);
          plbs.push({
            plbIndex: plbs.length,
            reason,
            refClaimId: refClaimId || null,
            amountCents: segment[i + 1]!,
          });
        }
        break;
    }
  }

  const parsed = eraSchema.safeParse({
    traceNo,
    payerTaxId,
    payerId,
    paidTotalCents,
    paidOn: bprDate || dtmDate,
    claims,
    plbs,
  });
  if (!parsed.success) throw new IngestError(validationReason(parsed.error));

  const era = parsed.data;
  const expected =
    era.claims.reduce((total, claim) => total + BigInt(claim.paidCents), 0n) -
    era.plbs.reduce((total, plb) => total + BigInt(plb.amountCents), 0n);
  if (BigInt(era.paidTotalCents) !== expected) {
    throw new IngestError(
      `BPR02 total is ${era.paidTotalCents} cents, expected ${expected} after PLB adjustments`,
    );
  }
  return era;
}

export function parse835Lite(content: string): { eras: EraRow[]; quarantined: QuarantinedRow[] } {
  const eras: EraRow[] = [];
  const quarantined: QuarantinedRow[] = [];
  let transaction: { segments: Segment[]; lineNo: number; start: number } | undefined;
  let lineNo = 0;
  let offset = 0;
  for (const raw of content.split('~')) {
    const start = offset;
    offset += raw.length + 1;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    lineNo++;
    const segment = trimmed.split('*');
    if (segment[0] === 'ST') {
      if (transaction) {
        quarantined.push({
          lineNo: transaction.lineNo,
          reason: 'Missing SE before next ST',
          raw: content.slice(transaction.start, start).trim(),
        });
      }
      transaction = { segments: [], lineNo, start };
    }
    if (!transaction) continue;
    transaction.segments.push(segment);
    if (segment[0] !== 'SE') continue;
    try {
      eras.push(readEra(transaction.segments));
    } catch (error) {
      if (!(error instanceof IngestError)) throw error;
      quarantined.push({
        lineNo: transaction.lineNo,
        reason: error.message,
        raw: content.slice(transaction.start, offset).trim(),
      });
    }
    transaction = undefined;
  }
  if (transaction) {
    quarantined.push({
      lineNo: transaction.lineNo,
      reason: 'Missing SE at end of file',
      raw: content.slice(transaction.start).trim(),
    });
  }
  return { eras, quarantined };
}
