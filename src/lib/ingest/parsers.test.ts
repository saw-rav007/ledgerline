import { describe, expect, it } from 'vitest';
import { BANK_HEADER, parseBankCsv } from './bank';
import { CHARGES_HEADER, parseChargesCsv } from './charges';
import { parse835Lite } from './era';
import { sha256Hex } from './hash';
import { PAYERS, payerFromDescription, payerFromTaxId } from './payers';
import { IngestError } from './validation';

const bankHeader = BANK_HEADER.join(',');
const chargesHeader = CHARGES_HEADER.join(',');

function era(segments: string[], control = '0001'): string {
  return [`ST*835*${control}`, ...segments, `SE*${segments.length + 2}*${control}`].join('~\r\n') + '~';
}

const payment = [
  'BPR*I*65.00*C*ACH*CCP*****1900000001******20260908',
  'TRN*1*EFT10000001*1900000001',
  'N1*PR*NORTHWIND HEALTH PLAN*XV*P01',
  'CLP*CLM1*1*100.00*100.00*0.00',
  'NM1*QC*1*******MI*PT01',
  'DTM*232*20260901',
  'CAS*CO*45*10.00*253*1.00',
  'SVC*HC:97035*100.00*100.00',
  'REF*1L*IGNORED',
  'CLP*CLM2*22*-20.00*-20.00*-1.00',
  'CAS*CO*45*-10.00*2*253*-1.00*1',
  'PLB*9900000001*20260908*WO:CLM1*10.00*WO:CLM2*5.00',
];

describe('bank CSV', () => {
  it('decodes quoted fields, normalizes line hashes, and detects traces and payers', () => {
    const raw = '2024-02-29,"$1,234.5","Blue Harbor Mutual, ""EFT""\r\nTRN*1*EFT001*1900000002",BR-1';
    const { rows, quarantined } = parseBankCsv(
      `\uFEFF${bankHeader}\r\n${raw}\r\n2024-03-01,-1.25,1900000003,BR-2\r\n`,
    );
    const description = 'Blue Harbor Mutual, "EFT"\nTRN*1*EFT001*1900000002';
    expect(quarantined).toEqual([]);
    expect(rows[0]).toEqual({
      postedOn: '2024-02-29',
      amountCents: 123450,
      description,
      bankRef: 'BR-1',
      traceNo: 'EFT001',
      payerId: 'P02',
      lineSha256: sha256Hex(`2024-02-29|123450|BR-1|${description}`),
      raw,
    });
    expect(rows[1]).toMatchObject({ amountCents: -125, traceNo: null, payerId: 'P03' });
    const equivalent = raw.replace('$1,234.5', '1234.50').replace('\r\n', '\n');
    expect(parseBankCsv(`${bankHeader}\n${equivalent}`).rows[0]?.lineSha256).toBe(rows[0]?.lineSha256);
  });

  it('reports bad dates, money, missing fields and quoting, then continues on the next record', () => {
    const bad = [
      '2026-02-29,1.20,deposit,BR-1',
      '2026-09-01,12.345,deposit,BR-2',
      '2026-09-01,1.00,deposit',
      '2026-09-01,1.00,"bad"x,BR-4',
    ];
    const valid = '2026-09-01,1.00,"unknown\npayer",BR-5';
    const afterMultiline = '2026-09-01,1.00,"",BR-6';
    const { rows, quarantined } = parseBankCsv([bankHeader, ...bad, valid, afterMultiline].join('\n'));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payerId).toBeNull();
    expect(quarantined.map(({ lineNo, raw }) => ({ lineNo, raw }))).toEqual(
      [...bad, afterMultiline].map((raw, i) => ({ lineNo: i === 4 ? 8 : i + 2, raw })),
    );
    expect(quarantined.map(({ reason }) => reason)).toEqual([
      expect.stringContaining('date'),
      expect.stringContaining('amount'),
      expect.stringContaining('4 CSV fields'),
      expect.stringContaining('quoting'),
      expect.stringContaining('description'),
    ]);
    expect(() => parseBankCsv('date,description,amount,bank_ref')).toThrow(IngestError);
  });
});

describe('charges CSV', () => {
  it('validates fields and hashes normalized cents', () => {
    const raw = 'CLM1,PT01,2024-02-29,97035,"$1,234.5",P01';
    const invalid = [
      'CLM2,PT01,2024-04-31,97035,1.00,P01',
      'CLM3,PT01,2024-02-29,97035,12.345,P01',
      'CLM4,PT01,2024-02-29,97035,1.00',
      'CLM5,PT01,2024-02-29,97035,1.00,P99',
      'CLM6,PT01,2024-02-29,97035,0.00,P01',
      'clm7,pt01,2024-02-29,7035,1.00,P01',
    ];
    const { rows, quarantined } = parseChargesCsv([chargesHeader, raw, ...invalid].join('\n'));
    expect(rows).toEqual([
      {
        claimId: 'CLM1',
        patientToken: 'PT01',
        dos: '2024-02-29',
        cpt: '97035',
        billedCents: 123450,
        payerId: 'P01',
        lineSha256: sha256Hex('CLM1|PT01|2024-02-29|97035|123450|P01'),
        lineNo: 2,
        raw,
      },
    ]);
    expect(quarantined.map((row) => row.raw)).toEqual(invalid);
    expect(() => parseChargesCsv(bankHeader)).toThrow(IngestError);
  });
});

describe('835-lite', () => {
  it('parses CAS, PLB, signed reversals, and the BPR date', () => {
    const { eras, quarantined } = parse835Lite(
      `ISA*envelope~\r\nGS*ignored~\r\n${era(payment)}\r\nIEA*ignored~`,
    );
    expect(quarantined).toEqual([]);
    expect(eras).toEqual([
      {
        traceNo: 'EFT10000001',
        payerTaxId: '1900000001',
        payerId: 'P01',
        paidTotalCents: 6500,
        paidOn: '2026-09-08',
        claims: [
          {
            clpIndex: 0,
            claimId: 'CLM1',
            statusCode: '1',
            billedCents: 10000,
            paidCents: 10000,
            patientRespCents: 0,
            patientToken: 'PT01',
            dos: '2026-09-01',
            cpt: '97035',
            adjustments: [
              { groupCode: 'CO', reasonCode: '45', amountCents: 1000 },
              { groupCode: 'CO', reasonCode: '253', amountCents: 100 },
            ],
          },
          {
            clpIndex: 1,
            claimId: 'CLM2',
            statusCode: '22',
            billedCents: -2000,
            paidCents: -2000,
            patientRespCents: -100,
            patientToken: null,
            dos: null,
            cpt: null,
            adjustments: [
              { groupCode: 'CO', reasonCode: '45', amountCents: -1000 },
              { groupCode: 'CO', reasonCode: '253', amountCents: -100 },
            ],
          },
        ],
        plbs: [
          { plbIndex: 0, reason: 'WO', refClaimId: 'CLM1', amountCents: 1000 },
          { plbIndex: 1, reason: 'WO', refClaimId: 'CLM2', amountCents: 500 },
        ],
      },
    ]);
  });

  it('quarantines each invalid transaction and resumes at the next ST', () => {
    const valid = era(['BPR*I*65.00', 'DTM*405*20260909', ...payment.slice(1)], '0002');
    const wrongTotal = era(['BPR*I*64.00', 'DTM*405*20260909', ...payment.slice(1)]);
    const wrongCount = era(payment).replace('SE*14*', 'SE*15*');
    const wrongMoney = era(payment).replace('100.00*100.00', '100.003*100.00');
    const unfinished = 'ST*835*0003~BPR*I*1.00~';
    const { eras, quarantined } = parse835Lite(
      ['ISA*header~', wrongTotal, wrongCount, wrongMoney, unfinished, valid, unfinished].join('\r\n'),
    );
    expect(eras).toHaveLength(1);
    expect(eras[0]?.paidOn).toBe('2026-09-09');
    expect(quarantined.map(({ lineNo, reason }) => [lineNo, reason])).toEqual([
      [2, expect.stringContaining('BPR02 total')],
      [17, expect.stringContaining('SE segment count')],
      [31, expect.stringContaining('billedCents')],
      [45, expect.stringContaining('Missing SE before next ST')],
      [62, expect.stringContaining('Missing SE at end of file')],
    ]);
    expect(quarantined[0]?.raw).toBe(wrongTotal);
  });
});

it('looks up all configured payers by name and tax ID', () => {
  for (const payer of PAYERS) {
    expect(payerFromDescription(`ACH ${payer.name.toLowerCase()} BATCH`)).toBe(payer.id);
    expect(payerFromDescription(`ACH ${payer.taxId}`)).toBe(payer.id);
    expect(payerFromTaxId(payer.taxId)).toBe(payer.id);
  }
  expect(payerFromTaxId('9999999999')).toBeNull();
});
