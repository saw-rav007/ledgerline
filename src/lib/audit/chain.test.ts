/**
 * Randomised tamper suite (A5): ≥ 200 cases across every tamper kind.
 * Each case builds a fresh valid chain, applies one tamper, and checks the verifier
 * (a) reports a break, (b) at the right seq, (c) of the right kind.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type AuditRow,
  type BreakKind,
  GENESIS,
  canonicalJson,
  hashEvent,
  sealEvent,
  toHex,
  verifyChain,
} from './chain';

export const TAMPER_SEED = 20261130;

/** Small deterministic PRNG (mulberry32) so the suite is reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildChain(n: number, rand: () => number): AuditRow[] {
  const rows: AuditRow[] = [];
  let prev: Uint8Array = GENESIS;
  const t0 = Date.UTC(2026, 9, 1);
  for (let seq = 1; seq <= n; seq++) {
    const row = sealEvent(prev, {
      seq,
      at: new Date(t0 + seq * 60_000),
      actor: rand() < 0.5 ? 'system' : 'demo-user',
      action: ['import', 'reconcile', 'resolve', 'post'][Math.floor(rand() * 4)]!,
      payload: { amountCents: Math.floor(rand() * 1_000_000), ref: `R${Math.floor(rand() * 1e6)}`, n: seq },
    });
    rows.push(row);
    prev = row.hash;
  }
  return rows;
}

const clone = (rows: AuditRow[]): AuditRow[] =>
  rows.map((r) => ({ ...r, payload: structuredClone(r.payload) }));
const rehashFrom = (rows: AuditRow[], from: number): void => {
  for (let i = from; i < rows.length; i++) {
    const prev = i === 0 ? GENESIS : rows[i - 1]!.hash;
    rows[i] = sealEvent(prev, { ...rows[i]!, seq: rows[i]!.seq });
  }
};

export type TamperKind =
  | 'modify-payload'
  | 'modify-actor'
  | 'modify-and-rehash'
  | 'delete-gap'
  | 'delete-renumber'
  | 'delete-tail'
  | 'insert-renumber'
  | 'insert-forged-link'
  | 'reorder-adjacent'
  | 'reorder-far'
  | 'rewrite-suffix';

interface Tampered {
  rows: AuditRow[];
  expectSeq: number;
  expectKinds: BreakKind[];
  needsAnchor: boolean;
}

export function tamper(kind: TamperKind, original: AuditRow[], rand: () => number): Tampered {
  const rows = clone(original);
  const n = rows.length;
  const pick = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1)); // inclusive idx
  switch (kind) {
    case 'modify-payload': {
      const i = pick(0, n - 1);
      const p = rows[i]!.payload as { amountCents: number };
      p.amountCents += 1 + Math.floor(rand() * 100);
      return { rows, expectSeq: i + 1, expectKinds: ['modified'], needsAnchor: false };
    }
    case 'modify-actor': {
      const i = pick(0, n - 1);
      rows[i] = { ...rows[i]!, actor: rows[i]!.actor + 'x' };
      return { rows, expectSeq: i + 1, expectKinds: ['modified'], needsAnchor: false };
    }
    case 'modify-and-rehash': {
      // attacker recomputes the edited row's own hash but not the rest of the chain
      const i = pick(0, n - 2);
      const p = rows[i]!.payload as { amountCents: number };
      p.amountCents -= 1;
      rows[i] = sealEvent(rows[i]!.prevHash, rows[i]!);
      return { rows, expectSeq: i + 1, expectKinds: ['modified'], needsAnchor: false };
    }
    case 'delete-gap': {
      const i = pick(0, n - 2);
      rows.splice(i, 1);
      return { rows, expectSeq: i + 1, expectKinds: ['missing'], needsAnchor: false };
    }
    case 'delete-renumber': {
      const i = pick(0, n - 2);
      rows.splice(i, 1);
      for (let j = i; j < rows.length; j++) rows[j] = { ...rows[j]!, seq: rows[j]!.seq - 1 };
      return { rows, expectSeq: i + 1, expectKinds: ['missing'], needsAnchor: false };
    }
    case 'delete-tail': {
      const k = pick(1, Math.min(5, n - 1));
      rows.splice(n - k, k);
      return { rows, expectSeq: n - k + 1, expectKinds: ['missing'], needsAnchor: true };
    }
    case 'insert-renumber': {
      const i = pick(1, n - 1); // insert before original index i
      const forged = sealEvent(rows[i - 1]!.hash, {
        seq: i + 1,
        at: new Date(rows[i - 1]!.at.getTime() + 1000),
        actor: 'attacker',
        action: 'resolve',
        payload: { amountCents: 999_999, ref: 'FORGED', n: -1 },
      });
      const after = rows.slice(i).map((r) => ({ ...r, seq: r.seq + 1 }));
      rows.splice(i, rows.length - i, forged, ...after);
      return { rows, expectSeq: i + 1, expectKinds: ['inserted'], needsAnchor: false };
    }
    case 'insert-forged-link': {
      // attacker replaces row i with a forged event correctly linked to i-1 (seq kept)
      const i = pick(1, n - 2);
      rows[i] = sealEvent(rows[i - 1]!.hash, {
        ...rows[i]!,
        actor: 'attacker',
        payload: { amountCents: 1, ref: 'FORGED', n: -1 },
      });
      return { rows, expectSeq: i + 1, expectKinds: ['modified', 'inserted'], needsAnchor: false };
    }
    case 'reorder-adjacent': {
      const i = pick(0, n - 2);
      const a = rows[i]!;
      const b = rows[i + 1]!;
      rows[i] = { ...b, seq: a.seq };
      rows[i + 1] = { ...a, seq: b.seq };
      return { rows, expectSeq: i + 1, expectKinds: ['reordered'], needsAnchor: false };
    }
    case 'reorder-far': {
      const i = pick(0, n - 4);
      const j = pick(i + 2, n - 1);
      const a = rows[i]!;
      const b = rows[j]!;
      rows[i] = { ...b, seq: a.seq };
      rows[j] = { ...a, seq: b.seq };
      return { rows, expectSeq: i + 1, expectKinds: ['reordered'], needsAnchor: false };
    }
    case 'rewrite-suffix': {
      // the strongest attacker: edits a row and re-hashes every later row
      const i = pick(0, n - 1);
      const p = rows[i]!.payload as { amountCents: number };
      p.amountCents += 5;
      rehashFrom(rows, i);
      // only the external anchor can tell; the verifier reports the anchor seq
      return { rows, expectSeq: n, expectKinds: ['modified'], needsAnchor: true };
    }
  }
}

export const TAMPER_KINDS: TamperKind[] = [
  'modify-payload',
  'modify-actor',
  'modify-and-rehash',
  'delete-gap',
  'delete-renumber',
  'delete-tail',
  'insert-renumber',
  'insert-forged-link',
  'reorder-adjacent',
  'reorder-far',
  'rewrite-suffix',
];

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
