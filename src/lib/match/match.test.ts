import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cents } from '@/lib/money';
import { matchClaims } from './claims';
import { businessDaysBetween } from './dates';
import { type DepositCand, type RemitCand, matchDeposits } from './deposits';
import { findSubsets } from './subset-sum';

const dep = (
  id: string,
  amount: number,
  postedOn: string,
  traceNo: string | null,
  payerId: string | null = 'P01',
): DepositCand => ({
  id,
  bankRef: `BR${id}`,
  postedOn,
  amountCents: cents(amount),
  traceNo,
  payerId,
});
const era = (id: string, total: number, paidOn: string, payerId = 'P01'): RemitCand => ({
  id,
  traceNo: `T${id}`,
  payerId,
  paidOn,
  totalCents: cents(total),
});
const types = (r: ReturnType<typeof matchDeposits>) => r.exceptions.map((e) => e.type).sort();

describe('business days', () => {
  it('skips weekends, signed', () => {
    expect(businessDaysBetween('2026-09-04', '2026-09-07')).toBe(1); // Fri → Mon
    expect(businessDaysBetween('2026-09-07', '2026-09-04')).toBe(-1);
    expect(businessDaysBetween('2026-09-01', '2026-09-01')).toBe(0);
    expect(businessDaysBetween('2026-09-01', '2026-09-08')).toBe(5);
  });
});

describe('subset-sum', () => {
  it('finds the unique set and reports several when they exist', () => {
    const items = [100, 250, 400, 1000].map((amount, i) => ({ id: `r${i}`, amount }));
    expect(findSubsets(items, 650).solutions.map((s) => s.map((x) => x.id).sort())).toEqual([['r1', 'r2']]);
    expect(findSubsets(items, 1500).solutions).toHaveLength(1); // 1000+400+100
    expect(findSubsets([...items, { id: 'r9', amount: 650 }], 650).solutions).toHaveLength(2);
    expect(findSubsets(items, 7).solutions).toHaveLength(0);
  });
  it('respects the size bound', () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, amount: 1 }));
    expect(findSubsets(items, 7, 6).solutions).toHaveLength(0);
  });
  it('every reported solution sums exactly (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 5000 }), { maxLength: 12 }),
        fc.integer({ min: 1, max: 20000 }),
        (xs, t) => {
          const res = findSubsets(
            xs.map((amount, i) => ({ id: String(i), amount })),
            t,
          );
          return res.solutions.every((s) => s.reduce((a, b) => a + b.amount, 0) === t && s.length <= 6);
        },
      ),
    );
  });
});

describe('deposit ↔ ERA matching', () => {
  it('trace + equal amount matches; trace with different amount is AMOUNT_MISMATCH', () => {
    const r = matchDeposits(
      [dep('1', 500, '2026-09-10', 'Ta'), dep('2', 480, '2026-09-10', 'Tb')],
      [era('a', 500, '2026-09-09'), era('b', 500, '2026-09-09')],
    );
    expect(r.matches.map((m) => [m.leftId, m.rightId, m.method])).toEqual([['1', 'a', 'trace_exact']]);
    expect(types(r)).toEqual(['AMOUNT_MISMATCH']);
  });

  it('split deposits sum to the ERA; a repeated equal deposit is a DUPLICATE_PAYMENT', () => {
    const split = matchDeposits(
      [dep('1', 300, '2026-09-10', 'Ta'), dep('2', 200, '2026-09-11', 'Ta')],
      [era('a', 500, '2026-09-09')],
    );
    expect(split.matches.map((m) => m.method)).toEqual(['trace_split', 'trace_split']);
    expect(split.exceptions).toEqual([]);
    const dup = matchDeposits(
      [dep('2', 500, '2026-09-11', 'Ta'), dep('1', 500, '2026-09-10', 'Ta')],
      [era('a', 500, '2026-09-09')],
    );
    expect(dup.matches.map((m) => m.leftId)).toEqual(['1']); // earliest wins
    expect(types(dup)).toEqual(['DUPLICATE_PAYMENT']);
  });

  it('lump deposit without trace matches the unique subset of same-payer ERAs in the window', () => {
    const eras = [
      era('a', 1200, '2026-09-08'),
      era('b', 800, '2026-09-09'),
      era('c', 555, '2026-09-09'),
      era('d', 2000, '2026-09-09', 'P02'),
    ];
    const r = matchDeposits([dep('1', 2000, '2026-09-10', null)], eras);
    expect(r.matches.map((m) => m.rightId).sort()).toEqual(['a', 'b']);
    expect(r.matches[0]!.method).toBe('subset_sum');
    // c has no deposit; d has the right amount but belongs to another payer
    expect(r.exceptions.map((e) => [e.type, e.refs.trace])).toEqual([
      ['UNMATCHED_REMIT', 'Tc'],
      ['UNMATCHED_REMIT', 'Td'],
    ]);
  });

  it('never auto-picks a tie: two ERAs with the same amount → AMBIGUOUS_MATCH with ranked suggestions', () => {
    const r = matchDeposits(
      [dep('1', 700, '2026-09-10', null)],
      [era('a', 700, '2026-09-09'), era('b', 700, '2026-09-07')],
    );
    expect(r.matches).toEqual([]);
    const amb = r.exceptions.find((e) => e.type === 'AMBIGUOUS_MATCH')!;
    expect(amb.suggestion).toHaveLength(2);
    expect(amb.suggestion[0]!.traces).toEqual(['Ta']); // closer date ranks first, still not auto-picked
  });

  it('ERAs outside ±3 business days are not candidates', () => {
    const r = matchDeposits([dep('1', 700, '2026-09-21', null)], [era('a', 700, '2026-09-14')]);
    expect(types(r)).toEqual(['UNMATCHED_DEPOSIT', 'UNMATCHED_REMIT']);
  });

  it('trace with no ERA is UNMATCHED_DEPOSIT (no amount guessing)', () => {
    const r = matchDeposits([dep('1', 700, '2026-09-10', 'Tzz')], [era('a', 700, '2026-09-09')]);
    expect(types(r)).toEqual(['UNMATCHED_DEPOSIT', 'UNMATCHED_REMIT']);
  });

  it('settled ERAs are sticky: a later equal deposit is a duplicate, not a new match', () => {
    const r = matchDeposits([dep('2', 500, '2026-09-12', 'Ta')], [era('a', 500, '2026-09-09')], undefined, {
      remitIds: new Set(['a']),
      depositByTrace: new Map([['Ta', 'BR1']]),
    });
    expect(r.matches).toEqual([]);
    expect(types(r)).toEqual(['DUPLICATE_PAYMENT']);
  });
});

describe('ERA claim ↔ charge matching', () => {
  const charges = [
    {
      id: 'c1',
      claimId: 'MR1000001',
      patientToken: 'PTA',
      dos: '2026-09-01',
      cpt: '97110',
      billedCents: cents(15000),
    },
    {
      id: 'c2',
      claimId: 'MR1000002',
      patientToken: 'PTB',
      dos: '2026-09-01',
      cpt: '97140',
      billedCents: cents(13500),
    },
  ];
  const rc = (
    id: string,
    claimId: string,
    patientToken: string | null,
    dos: string | null,
    cpt: string | null,
  ) => ({
    id,
    trace: 'T1',
    clpIndex: 0,
    claimId,
    patientToken,
    dos,
    cpt,
    paidCents: cents(100),
    statusCode: '1',
  });
  it('exact claim id, then patient+DOS+CPT fallback, else UNKNOWN_CLAIM', () => {
    const r = matchClaims(
      [
        rc('a', 'MR1000001', null, null, null),
        rc('b', 'MR100000X', 'PTB', '2026-09-01', '97140'),
        rc('c', 'ZZ1', 'PTQ', '2026-09-03', '97110'),
      ],
      charges,
    );
    expect(r.matches.map((m) => [m.leftId, m.rightId, m.method, m.score])).toEqual([
      ['a', 'c1', 'claim_id', 10000],
      ['b', 'c2', 'patient_dos_cpt', 9000],
    ]);
    expect(r.exceptions.map((e) => e.type)).toEqual(['UNKNOWN_CLAIM']);
  });
});
