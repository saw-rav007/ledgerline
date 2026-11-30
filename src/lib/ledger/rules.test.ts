import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cents } from '@/lib/money';
import {
  assertBalanced,
  netLines,
  postCharge,
  postDeposit,
  postPlb,
  postRemitClaim,
  postReversal,
  postSuspenseReclass,
} from './rules';

const c = cents;
const base = {
  trace: 'EFT1',
  clpIndex: 0,
  payerId: 'P01',
  paidOn: '2026-09-10',
  claimIdAsSent: 'MR1',
  chargeClaimId: 'MR1',
};
const line = (account: string, debit: number, credit: number) => ({
  account,
  debit: c(debit),
  credit: c(credit),
});

describe('posting rules', () => {
  it('charge: Dr A/R:payer / Cr Revenue', () => {
    const s = postCharge({
      lineSha256: 'h',
      claimId: 'MR1',
      dos: '2026-09-01',
      payerId: 'P01',
      billedCents: c(15000),
    })!;
    expect(s.idempotencyKey).toBe('charge:h');
    expect(s.lines).toEqual([line('1200:P01', 15000, 0), line('4000', 0, 15000)]);
  });

  it('paid claim with CO and PR adjustments clears A/R exactly', () => {
    const s = postRemitClaim({
      ...base,
      statusCode: '1',
      paidCents: c(8640),
      adjustments: [
        { groupCode: 'CO', reasonCode: '45', amountCents: c(4200) },
        { groupCode: 'PR', reasonCode: '2', amountCents: c(2160) },
      ],
    })!;
    expect(s.lines).toEqual([
      line('1100:P01', 8640, 0),
      line('1200:P01', 0, 15000),
      line('1300', 2160, 0),
      line('4100', 4200, 0),
    ]);
  });

  it('denial posts CO to Denials, not contractual', () => {
    const s = postRemitClaim({
      ...base,
      statusCode: '4',
      paidCents: c(0),
      adjustments: [{ groupCode: 'CO', reasonCode: '50', amountCents: c(15000) }],
    })!;
    expect(s.lines).toEqual([line('1200:P01', 0, 15000), line('4200', 15000, 0)]);
  });

  it('unknown claim holds the cash in suspense', () => {
    const s = postRemitClaim({
      ...base,
      chargeClaimId: null,
      statusCode: '1',
      paidCents: c(500),
      adjustments: [],
    })!;
    expect(s.kind).toBe('remit_unknown_claim');
    expect(s.lines).toEqual([line('1100:P01', 500, 0), line('1900', 0, 500)]);
  });

  it('reversal is the exact mirror of the prior posting', () => {
    const prior = postRemitClaim({
      ...base,
      statusCode: '1',
      paidCents: c(9000),
      adjustments: [{ groupCode: 'CO', reasonCode: '45', amountCents: c(6000) }],
    })!;
    const rev = postReversal({ ...base, trace: 'EFT2', clpIndex: 3 }, prior);
    expect(rev.idempotencyKey).toBe('remit:EFT2:3');
    expect(rev.kind).toBe('remit_reversal');
    const net = netLines([...prior.lines, ...rev.lines].map((l) => [l.account, '__', c(l.debit - l.credit)]));
    expect(net.filter((l) => l.account !== '__')).toEqual([]);
    // status 22 without the prior on file: negative amounts mirror via sign
    const viaSign = postRemitClaim({
      ...base,
      statusCode: '22',
      paidCents: c(-9000),
      adjustments: [{ groupCode: 'CO', reasonCode: '45', amountCents: c(-6000) }],
    })!;
    expect(viaSign.lines).toEqual(rev.lines);
  });

  it('PLB recoupment reopens A/R against clearing', () => {
    const s = postPlb({
      trace: 'EFT1',
      plbIndex: 0,
      payerId: 'P02',
      paidOn: '2026-09-10',
      refClaimId: 'MR9',
      amountCents: c(2500),
    })!;
    expect(s.lines).toEqual([line('1100:P02', 0, 2500), line('1200:P02', 2500, 0)]);
  });

  it('deposit: Dr Bank / Cr clearing when matched, suspense otherwise; reclass later', () => {
    const d = { lineSha256: 'x', bankRef: 'BR1', postedOn: '2026-09-11', amountCents: c(777) };
    expect(postDeposit(d, 'P03')!.lines).toEqual([line('1000', 777, 0), line('1100:P03', 0, 777)]);
    expect(postDeposit(d, null)!.lines).toEqual([line('1000', 777, 0), line('1900', 0, 777)]);
    expect(postDeposit(d, 'P03')!.idempotencyKey).toBe(postDeposit(d, null)!.idempotencyKey); // bank debited once
    expect(postSuspenseReclass(d, 'P03', '2026-09-12')!.lines).toEqual([
      line('1100:P03', 0, 777),
      line('1900', 777, 0),
    ]);
  });

  it('a zero claim with no adjustments posts nothing', () => {
    expect(postRemitClaim({ ...base, statusCode: '1', paidCents: c(0), adjustments: [] })).toBeNull();
  });

  it('netLines always balances, for any movements (property)', () => {
    const acct = fc.constantFrom('1000', '1100:P01', '1200:P01', '1300', '1900', '4000', '4100');
    fc.assert(
      fc.property(
        fc.array(fc.tuple(acct, acct, fc.integer({ min: -1e9, max: 1e9 })), { minLength: 1, maxLength: 30 }),
        (moves) => {
          const lines = netLines(moves.map(([a, b, n]) => [a, b, c(n)]));
          if (lines.length === 0) return true;
          const spec = {
            idempotencyKey: 'k',
            kind: 'resolve' as const,
            occurredOn: '2026-09-01',
            sourceRef: 'x',
            memo: '',
            lines,
          };
          assertBalanced(spec);
          return true;
        },
      ),
    );
  });
});
