import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MoneyError, add, cents, formatCents, neg, parseMoney, sub, sum, toDecimal } from './money';

const amount = fc.integer({ min: -99_999_999_999, max: 99_999_999_999 });

describe('money', () => {
  it('parses common decimal forms into integer cents', () => {
    expect(parseMoney('0')).toBe(0);
    expect(parseMoney('12')).toBe(1200);
    expect(parseMoney('12.3')).toBe(1230);
    expect(parseMoney('12.34')).toBe(1234);
    expect(parseMoney('-0.05')).toBe(-5);
    expect(parseMoney('$1,234.56')).toBe(123456);
    expect(parseMoney('-$1,234.56')).toBe(-123456);
    expect(parseMoney('(12.00)')).toBe(-1200);
    expect(parseMoney(' 7.10 ')).toBe(710);
    // the classic float trap: 0.1 + 0.2 and 1.005
    expect(add(parseMoney('0.10'), parseMoney('0.20'))).toBe(30);
    expect(parseMoney('1.005'.slice(0, 4))).toBe(100);
  });

  it('rejects ambiguous or lossy input instead of rounding', () => {
    for (const bad of ['1.005', '', 'abc', '1.2.3', '1e5', 'NaN', '--1', '12,34', '0x10']) {
      expect(() => parseMoney(bad), bad).toThrow(MoneyError);
    }
    expect(() => cents(1.5)).toThrow(MoneyError);
    expect(() => cents(Number.MAX_SAFE_INTEGER + 1)).toThrow(MoneyError);
    expect(() => cents('12.5')).toThrow(MoneyError);
    expect(() => cents(2n ** 60n)).toThrow(MoneyError);
  });

  it('round-trips parse(toDecimal(c)) === c for all amounts', () => {
    fc.assert(fc.property(amount, (n) => parseMoney(toDecimal(cents(n))) === n));
  });

  it('round-trips parse(formatCents(c)) === c for all amounts', () => {
    fc.assert(fc.property(amount, (n) => parseMoney(formatCents(cents(n))) === n));
  });

  it('accepts db bigint / string forms', () => {
    fc.assert(fc.property(amount, (n) => cents(BigInt(n)) === n && cents(String(n)) === n));
  });

  it('arithmetic is exact and associative', () => {
    fc.assert(
      fc.property(fc.array(amount, { maxLength: 50 }), (xs) => {
        const cs = xs.map((x) => cents(x));
        const s = sum(cs);
        return s === sum([...cs].reverse()) && sub(s, s) === 0 && add(s, neg(s)) === 0;
      }),
    );
  });

  it('formats for display', () => {
    expect(formatCents(cents(0))).toBe('$0.00');
    expect(formatCents(cents(5))).toBe('$0.05');
    expect(formatCents(cents(-123456789))).toBe('-$1,234,567.89');
    expect(toDecimal(cents(-5))).toBe('-0.05');
  });
});

/** A8: no float parsing in money paths. The ESLint rule enforces this too; this test is a backstop. */
describe('no float paths in money code', () => {
  const roots = ['src/lib/money.ts', 'src/lib/ledger', 'src/lib/match', 'src/lib/ingest'];
  const files: string[] = [];
  const walk = (p: string): void => {
    let st;
    try {
      st = statSync(p);
    } catch {
      return;
    }
    if (st.isDirectory()) for (const f of readdirSync(p)) walk(join(p, f));
    else if (/\.ts$/.test(p) && !/\.test\.ts$/.test(p)) files.push(p);
  };
  roots.forEach(walk);

  it('finds money source files', () => {
    expect(files.length).toBeGreaterThan(0);
  });
  it.each(files.map((f) => [f]))('%s has no parseFloat / Number() / toFixed', (f) => {
    const src = readFileSync(f, 'utf8');
    expect(src).not.toMatch(/\bparseFloat\s*\(/);
    expect(src).not.toMatch(/(?<![.\w])Number\s*\(/);
    expect(src).not.toMatch(/\.toFixed\s*\(/);
  });
});
