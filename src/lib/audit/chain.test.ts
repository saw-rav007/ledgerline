/**
 * Randomised tamper suite (A5): ≥ 200 cases across every tamper kind.
 * Each case builds a fresh valid chain, applies one tamper, and checks the verifier
 * (a) reports a break, (b) at the right seq, (c) of the right kind.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson, hashEvent, toHex, verifyChain } from './chain';
import { TAMPER_KINDS, TAMPER_SEED, buildChain, rng, runTamperSuite, tamper } from './tamper';

describe('canonical json', () => {
  it('sorts keys, no whitespace, integers only', () => {
    expect(canonicalJson({ b: 1, a: [true, null, 'x'], c: { z: 1, y: 2 } })).toBe(
      '{"a":[true,null,"x"],"b":1,"c":{"y":2,"z":1}}',
    );
    expect(() => canonicalJson({ amount: 1.5 })).toThrow();
  });
  it('is independent of key insertion order', () => {
    fc.assert(
      fc.property(fc.dictionary(fc.string(), fc.integer()), (d) => {
        const reversed = Object.fromEntries(Object.entries(d).reverse());
        return canonicalJson(d) === canonicalJson(reversed);
      }),
    );
  });
});

describe('audit chain', () => {
  it('verifies an untouched chain and reports its head', () => {
    const rows = buildChain(50, rng(1));
    const r = verifyChain(rows);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.head).toEqual({ seq: 50, hash: toHex(rows[49]!.hash) });
    expect(verifyChain(rows, { seq: 50, hash: toHex(rows[49]!.hash) }).ok).toBe(true);
    expect(verifyChain([]).ok).toBe(true);
  });

  it('genesis is 32 zero bytes and hash covers prev_hash', () => {
    const rows = buildChain(2, rng(2));
    expect(toHex(rows[0]!.prevHash)).toBe('0'.repeat(64));
    expect(hashEvent(rows[1]!.hash, rows[1]!)).not.toEqual(rows[1]!.hash);
  });

  const CASES_PER_KIND = 20; // 11 kinds × 20 = 220 randomised cases
  const rand = rng(TAMPER_SEED);
  const cases = TAMPER_KINDS.flatMap((kind) =>
    Array.from({ length: CASES_PER_KIND }, (_, k) => ({ kind, k, len: 8 + Math.floor(rand() * 60) })),
  );

  it(`runs ≥ 200 randomised tamper cases`, () => {
    expect(cases.length).toBeGreaterThanOrEqual(200);
    const suite = runTamperSuite(CASES_PER_KIND);
    expect(suite.cases).toBeGreaterThanOrEqual(200);
    expect(suite.detected).toBe(suite.cases);
  });

  it.each(cases)('detects $kind #$k (len $len)', ({ kind, k, len }) => {
    const r = rng(TAMPER_SEED + k * 7919 + kind.length);
    const original = buildChain(len, r);
    const anchor = { seq: len, hash: toHex(original[len - 1]!.hash) };
    const t = tamper(kind, original, r);
    const res = verifyChain(t.rows, t.needsAnchor ? anchor : undefined);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(t.expectKinds).toContain(res.kind);
      expect(res.brokenSeq).toBe(t.expectSeq);
    }
    // with the anchor every case is detected too
    expect(verifyChain(t.rows, anchor).ok).toBe(false);
  });
});
