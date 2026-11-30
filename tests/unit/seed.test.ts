import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type SeedFile = { name: string; content: string };
type ErrorRefs = {
  outcome: 'match' | 'exception' | 'idempotent';
  exceptionType?: string;
  trace?: string;
  originalTrace?: string;
  reversalTrace?: string;
  claimId?: string;
  bankRef?: string;
  [key: string]: string | string[] | undefined;
};
type SeedOutput = {
  chargesCsv: SeedFile;
  bankCsvFiles: SeedFile[];
  eraFiles: SeedFile[];
  groundTruth: {
    counts: Record<string, number>;
    totals: { billedCents: number; paidCents: number; depositedCents: number };
    openClaims: number;
    errors: { type: string; id: string; note: string; expected: ErrorRefs }[];
    links: {
      depositRemit: { bankRef: string; trace: string }[];
      remitClaimCharge: { trace: string; clpIndex: number; remitClaimId: string; chargeClaimId: string }[];
    };
    expectedExceptions: { type: string; ref: Record<string, string>; errorId: string }[];
  };
};

// @ts-expect-error The standalone Node config has no TypeScript declaration.
const { CONFIG } = await import('../../scripts/seed/config.mjs');
const { generate }: { generate: (config: unknown) => SeedOutput } =
  // @ts-expect-error The standalone Node generator has no TypeScript declaration.
  await import('../../scripts/seed/generate.mjs');

function exists<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Expected a fixture field or referenced row');
  return value;
}

function cents(text: string | undefined) {
  const value = exists(text);
  if (!/^-?\d+\.\d{2}$/.test(value)) throw new Error(`Invalid amount: ${value}`);
  const [whole, fraction] = value.replace(/^-/, '').split('.');
  const result = parseInt(exists(whole), 10) * 100 + parseInt(exists(fraction), 10);
  return value.startsWith('-') ? -result : result;
}

const data = generate(CONFIG);
const { groundTruth: truth } = data;
const charges = data.chargesCsv.content
  .trimEnd()
  .split('\n')
  .slice(1)
  .map((line) => {
    const [id, token, date, cpt, billed, payer] = line.split(',').map(exists);
    return {
      id: exists(id),
      token: exists(token),
      date: exists(date),
      cpt: exists(cpt),
      billed: cents(billed),
      payer,
    };
  });
const chargeById = new Map(charges.map((charge) => [charge.id, charge]));

const bankRows = data.bankCsvFiles.map(({ content }) => content.trimEnd().split('\n').slice(1));
const deposits = [...new Set(bankRows.flat())].map((row) => {
  const [, date, amount, payer, trace, ref] = exists(
    /^([\d-]+),([\d.]+),"ACH CREDIT (.+?) HCCLAIMPMT (?:BATCH|TRN\*1\*(EFT\d{8})\*\d{10}\\)",(BR\d{9})$/.exec(
      row,
    ) ?? undefined,
  );
  return { date: exists(date), amount: cents(amount), payer, trace, ref: exists(ref) };
});
const depositByRef = new Map(deposits.map((deposit) => [deposit.ref, deposit]));

const eraByTrace = new Map(
  [...new Set(data.eraFiles.map(({ content }) => content))].map((content) => {
    const segments = content
      .split('~\n')
      .filter(Boolean)
      .map((segment) => segment.split('*'));
    const pick = (tag: string) => exists(segments.find(([type]) => type === tag));
    const [, , trace] = pick('TRN');
    const [, , date] = pick('DTM');
    const [, , payer] = pick('N1');
    const total = cents(pick('BPR')[2]);
    const takebacks = segments.filter(([tag]) => tag === 'PLB').map((segment) => cents(segment[4]));
    const claims = segments.flatMap((segment, start) => {
      const [tag, id, status, billed, paid, patient] = segment;
      if (tag !== 'CLP') return [];
      const rest = segments.slice(start + 1);
      const serviceIndex = rest.findIndex(([type]) => type === 'SVC');
      const token = exists(rest[0]?.at(-1));
      const dos = isoDate(exists(rest[1]?.[2]));
      const cpt = exists(rest[serviceIndex]?.[1]?.split(':')[1]);
      const adjustments = rest
        .slice(2, serviceIndex)
        .map(([, group, reason, amount]) => ({ group, reason, amount: cents(amount) }));
      return [
        {
          id: exists(id),
          status,
          billed: cents(billed),
          paid: cents(paid),
          patient: cents(patient),
          token,
          dos,
          cpt,
          adjustments,
        },
      ];
    });
    return [exists(trace), { date: isoDate(exists(date)), payer, total, claims, takebacks, segments }];
  }),
);

function isoDate(date: string) {
  return `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`;
}

function shift(date: string, days: number) {
  const result = new Date(`${date}T00:00:00Z`);
  while (days !== 0) {
    const direction = Math.sign(days);
    result.setUTCDate(result.getUTCDate() + direction);
    if (result.getUTCDay() >= 1 && result.getUTCDay() <= 5) days -= direction;
  }
  return result.toISOString().slice(0, 10);
}

const dateMs = (date: string) => Date.parse(`${date}T00:00:00Z`);
const weekday = (date: string) => [1, 2, 3, 4, 5].includes(new Date(dateMs(date)).getUTCDay());
const elapsedDays = (early: string, late: string) => (dateMs(late) - dateMs(early)) / 86400000;

describe('synthetic seed data', () => {
  it('is deterministic and covers every configured error', () => {
    expect(JSON.stringify(generate(CONFIG))).toBe(JSON.stringify(data));
    expect(charges.length).toBeGreaterThanOrEqual(4800);
    expect(charges.length).toBeLessThanOrEqual(5400);
    const minimums = {
      duplicate_era_file: 2,
      duplicate_bank_line: 6,
      partial_payment: 100,
      denial: 150,
      reversal: 50,
      lump_deposit: 5,
      split_deposit: 4,
      recoupment: 6,
      unknown_claim_recoverable: 5,
      unknown_claim: 5,
      amount_mismatch: 5,
      late_era: 6,
      orphan_deposit: 3,
      missing_deposit: 3,
      late_deposit_outside_window: 1,
      ambiguous_deposit: 3,
    };
    for (const [type, minimum] of Object.entries(minimums)) {
      expect(truth.errors.filter((error) => error.type === type).length, type).toBeGreaterThanOrEqual(
        minimum,
      );
    }
    expect(truth.errors.map(({ id }) => id)).toEqual(
      truth.errors.map((_, index) => `E${String(index + 1).padStart(4, '0')}`),
    );
    expect(truth.expectedExceptions).toEqual(
      truth.errors.flatMap(({ id, expected }) => {
        const { bankRef, trace, claimId, outcome, exceptionType } = expected;
        if (outcome !== 'exception') return [];
        const ref = Object.fromEntries(
          Object.entries({ bankRef, trace, claimId }).filter(([, value]) => value),
        );
        return [{ type: exceptionType, ref, errorId: id }];
      }),
    );
  });

  it('reconciles file totals, transaction controls and export overlap', () => {
    expect(truth.counts).toEqual({
      charges: charges.length,
      remitClaims: [...eraByTrace.values()].reduce((total, era) => total + era.claims.length, 0),
      eras: eraByTrace.size,
      bankLines: deposits.length,
      bankFiles: 2,
      eraFiles: data.eraFiles.length,
    });
    expect(truth.totals).toEqual({
      billedCents: charges.reduce((total, charge) => total + charge.billed, 0),
      paidCents: [...eraByTrace.values()].reduce((total, era) => total + era.total, 0),
      depositedCents: deposits.reduce((total, deposit) => total + deposit.amount, 0),
    });
    for (const { claims, total, takebacks, segments } of eraByTrace.values()) {
      const end = exists(segments.at(-1));
      expect(end).toEqual(['SE', String(segments.length), segments[0]?.[2]]);
      expect(total).toBe(
        claims.reduce((sum, { paid }) => sum + paid, 0) - takebacks.reduce((sum, cents) => sum + cents, 0),
      );
    }
    expect(data.bankCsvFiles.map(({ name }) => name)).toEqual([
      'bank_2026-09-01_2026-10-02.csv',
      'bank_2026-09-29_2026-10-30.csv',
    ]);
    const overlap = bankRows.map((rows) =>
      rows.filter((row) => row.slice(0, 10) >= '2026-09-29' && row.slice(0, 10) <= '2026-10-02'),
    );
    expect(overlap[0]).not.toHaveLength(0);
    expect(overlap[0]).toEqual(overlap[1]);
    expect(depositByRef.size).toBe(deposits.length);
    expect(
      deposits.every(
        ({ amount, date }) => amount > 0 && weekday(date) && date >= '2026-09-01' && date <= '2026-10-30',
      ),
    ).toBe(true);
    for (const { expected } of truth.errors.filter(({ type }) => type === 'duplicate_era_file')) {
      const original = exists(data.eraFiles.find(({ name }) => name === expected.duplicateOf));
      const resend = exists(data.eraFiles.find(({ name }) => name === expected.fileName));
      expect(resend.name).not.toBe(original.name);
      expect(resend.content).toBe(original.content);
    }
  });

  it('keeps charges unique and resolves every true remittance claim to its charge', () => {
    const tuple = ({ token, date, cpt }: (typeof charges)[number]) => `${token}/${date}/${cpt}`;
    expect(new Set(charges.map(tuple)).size).toBe(charges.length);
    expect(new Set(charges.map(({ id }) => id)).size).toBe(charges.length);
    const patientPayers = new Map(charges.map(({ token, payer }) => [token, payer]));
    expect(patientPayers.size).toBe(1800);
    expect(
      charges.every(({ token, payer, date }) => patientPayers.get(token) === payer && weekday(date)),
    ).toBe(true);
    for (const { trace, clpIndex, remitClaimId, chargeClaimId } of truth.links.remitClaimCharge) {
      const era = exists(eraByTrace.get(trace));
      const claim = exists(era.claims[clpIndex]);
      const charge = exists(chargeById.get(chargeClaimId));
      const { id, token, dos, cpt, adjustments, paid, billed } = claim;
      const delta = elapsedDays(dos, era.date);
      expect([id, token, dos, cpt]).toEqual([remitClaimId, charge.token, charge.date, charge.cpt]);
      if (claim.status === '22' || delta > 21) {
        expect(
          truth.errors.some(
            ({ type, expected }) =>
              type === 'reversal' && expected.claimId === id && expected.reversalTrace === trace,
          ),
        ).toBe(true);
      } else {
        expect(delta).toBeGreaterThanOrEqual(7);
      }
      expect(Math.abs(billed)).toBe(charge.billed);
      expect(paid + adjustments.reduce((total, { amount }) => total + amount, 0)).toBe(billed);
    }
    expect(truth.openClaims).toBe(
      charges.length - new Set(truth.links.remitClaimCharge.map(({ chargeClaimId }) => chargeClaimId)).size,
    );
    for (const { expected } of truth.errors.filter(({ type }) => type === 'unknown_claim')) {
      const item = exists(
        exists(eraByTrace.get(exists(expected.trace))).claims.find(({ id }) => id === expected.claimId),
      );
      expect(chargeById.has(item.id)).toBe(false);
      expect(patientPayers.has(item.token)).toBe(false);
      expect(charges.some(({ date }) => date === item.dos)).toBe(false);
    }
  });

  it('matches normal credits and split totals and finds the exact untraced subsets', () => {
    const split = new Set(
      truth.errors.filter(({ type }) => type === 'split_deposit').map(({ expected }) => expected.trace),
    );
    const tracesWithCredit = new Set(deposits.flatMap(({ trace }) => (trace ? [trace] : [])));
    const links = truth.links.depositRemit;
    for (const { bankRef, trace } of links) {
      const deposit = exists(depositByRef.get(bankRef));
      if (!deposit.trace) continue;
      expect(deposit.trace).toBe(trace);
      if (!split.has(trace)) expect(deposit.amount).toBe(exists(eraByTrace.get(trace)).total);
    }
    for (const trace of split) {
      const banks = links
        .filter((link) => link.trace === trace)
        .map(({ bankRef }) => exists(depositByRef.get(bankRef)));
      expect(banks).toHaveLength(2);
      expect(banks.reduce((total, { amount }) => total + amount, 0)).toBe(
        exists(eraByTrace.get(exists(trace))).total,
      );
    }
    for (const deposit of deposits.filter(({ trace }) => !trace)) {
      const candidates = [...eraByTrace].filter(
        ([trace, era]) =>
          !tracesWithCredit.has(trace) &&
          era.payer === deposit.payer &&
          era.date >= shift(deposit.date, -3) &&
          era.date <= shift(deposit.date, 3),
      );
      const subsets = candidates.reduce<string[][]>(
        (sets, [trace]) => sets.concat(sets.filter((set) => set.length < 6).map((set) => [...set, trace])),
        [[]],
      );
      const solutions = subsets.filter(
        (set) =>
          set.length &&
          set.reduce((sum, trace) => sum + exists(eraByTrace.get(trace)).total, 0) === deposit.amount,
      );
      const linked = links.filter(({ bankRef }) => bankRef === deposit.ref).map(({ trace }) => trace);
      const { type, expected } = exists(
        truth.errors.find(({ expected }) => expected.bankRef === deposit.ref),
      );
      if (type === 'lump_deposit') {
        expect(linked.length).toBeGreaterThanOrEqual(2);
        expect(linked.length).toBeLessThanOrEqual(4);
        expect(solutions.map((set) => set.sort())).toEqual([linked.sort()]);
      } else {
        expect(type).toBe('ambiguous_deposit');
        expect(linked).toEqual([]);
        expect(solutions).toHaveLength(2);
        expect(solutions.every((solution) => solution.length === 1)).toBe(true);
        expect(solutions.flat().sort()).toEqual([...(expected.candidates ?? [])].sort());
        expect(expected.allowUnmatchedRemit).toEqual(expected.candidates);
        expect(expected.candidates).toContain(expected.trueTrace);
      }
    }
  });

  it('uses signed inverse CLPs for reversals and earlier payments for takebacks', () => {
    for (const { type, expected } of truth.errors) {
      if (type === 'reversal') {
        const original = exists(eraByTrace.get(exists(expected.originalTrace)));
        const later = exists(eraByTrace.get(exists(expected.reversalTrace)));
        const originalClaim = exists(original.claims.find(({ id }) => id === expected.claimId));
        const entries = later.claims.filter(({ id }) => id === expected.claimId);
        expect(later.payer).toBe(original.payer);
        expect(elapsedDays(original.date, later.date)).toBeGreaterThanOrEqual(5);
        expect(elapsedDays(original.date, later.date)).toBeLessThanOrEqual(15);
        expect(entries.map(({ status }) => status)).toEqual(['22', '1']);
        const reversed = exists(entries[0]);
        const corrected = exists(entries[1]);
        const opposite = (amount: number) => (amount === 0 ? 0 : -amount);
        expect([reversed.billed, reversed.paid, reversed.patient]).toEqual(
          [originalClaim.billed, originalClaim.paid, originalClaim.patient].map(opposite),
        );
        expect(reversed.adjustments).toEqual(
          originalClaim.adjustments.map((adjustment) => ({
            ...adjustment,
            amount: opposite(adjustment.amount),
          })),
        );
        const reduction = (originalClaim.paid - corrected.paid) * 100;
        expect(reduction).toBeGreaterThanOrEqual(originalClaim.paid * 5);
        expect(reduction).toBeLessThanOrEqual(originalClaim.paid * 15);
      } else if (type === 'recoupment') {
        const era = exists(eraByTrace.get(exists(expected.trace)));
        const plb = exists(era.segments.find(([tag]) => tag === 'PLB'));
        const previous = exists(
          [...eraByTrace.values()].find(
            (candidate) =>
              candidate.payer === era.payer &&
              candidate.date < era.date &&
              candidate.claims.some(({ id }) => id === expected.claimId),
          ),
        );
        const claim = exists(previous.claims.find(({ id }) => id === expected.claimId));
        expect(plb[3]).toBe(`WO:${claim.id}`);
        expect(cents(plb[4]) * 10).toBeGreaterThanOrEqual(claim.paid);
        expect(cents(plb[4])).toBeLessThanOrEqual(claim.paid);
      }
    }
  });

  it('uses no floating-point money parsers or formatters', () => {
    const source = readFileSync(new URL('../../scripts/seed/generate.mjs', import.meta.url), 'utf8');
    expect(source).not.toMatch(/\b(?:parseFloat|toFixed|Number)\s*\(/);
  });
});
