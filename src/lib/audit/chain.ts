/**
 * Audit hash chain: pure functions (no DB). [lead]
 *
 *   hash_n = SHA-256(prev_hash_n || canonical_json({seq, at, actor, action, payload}))
 *   prev_hash_1 = 32 zero bytes (genesis)
 *
 * canonical_json: object keys sorted, no whitespace, numbers must be safe integers
 * (money is already integer cents), `at` as an ISO-8601 UTC string.
 */
import { createHash } from 'node:crypto';

export const GENESIS: Uint8Array = new Uint8Array(32);

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export interface AuditContent {
  seq: number;
  at: Date;
  actor: string;
  action: string;
  payload: Json;
}

export interface AuditRow extends AuditContent {
  prevHash: Uint8Array;
  hash: Uint8Array;
}

export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isSafeInteger(value)) throw new TypeError(`canonical json: non-integer number ${value}`);
      return String(value);
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      if (value instanceof Date) return JSON.stringify(value.toISOString());
      if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
    }
    default:
      throw new TypeError(`canonical json: unsupported ${typeof value}`);
  }
}

export function hashEvent(prevHash: Uint8Array, content: AuditContent): Uint8Array {
  const body = canonicalJson({
    seq: content.seq,
    at: content.at.toISOString(),
    actor: content.actor,
    action: content.action,
    payload: content.payload,
  });
  return new Uint8Array(createHash('sha256').update(prevHash).update(body, 'utf8').digest());
}

export function sealEvent(prevHash: Uint8Array, content: AuditContent): AuditRow {
  return { ...content, prevHash, hash: hashEvent(prevHash, content) };
}

export const toHex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
export const fromHex = (h: string): Uint8Array => new Uint8Array(Buffer.from(h, 'hex'));

function eq(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export type BreakKind = 'modified' | 'missing' | 'inserted' | 'reordered';

export interface Anchor {
  /** Last seq and head hash recorded outside the database (e.g. an exported checkpoint). */
  seq: number;
  hash: string;
}

export type VerifyResult =
  | { ok: true; count: number; head: Anchor | null }
  | { ok: false; count: number; brokenSeq: number; kind: BreakKind; detail: string };

/**
 * Verify a chain. `rows` must be in the order the store returns them for ORDER BY seq
 * (the verifier sorts defensively). Reports the first broken seq and the kind of break.
 *
 * Without an anchor, an attacker who rewrites every hash after their edit, or who drops
 * the tail, is not detectable by any hash chain. With an anchor (head seq + hash kept
 * outside the DB) both are detected.
 */
export function verifyChain(input: Iterable<AuditRow>, anchor?: Anchor): VerifyResult {
  const rows = [...input].sort((a, b) => a.seq - b.seq);
  const bySeqHash = new Map<string, number>(); // hash hex -> index
  rows.forEach((r, i) => bySeqHash.set(toHex(r.hash), i));

  let prev: Uint8Array = GENESIS;
  let expectedSeq = 1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const fail = (kind: BreakKind, detail: string, seq = r.seq): VerifyResult => ({
      ok: false,
      count: rows.length,
      brokenSeq: seq,
      kind,
      detail,
    });

    if (r.seq < expectedSeq) return fail('inserted', `duplicate seq ${r.seq}`);
    if (r.seq > expectedSeq)
      return fail('missing', `seq ${expectedSeq} absent (next is ${r.seq})`, expectedSeq);

    const linked = bySeqHash.get(toHex(r.prevHash)); // index of the row this one links to
    const selfOk = eq(hashEvent(r.prevHash, r), r.hash);
    if (!selfOk) {
      // Content that only verifies under another seq was moved. Which seq tells us how.
      let origSeq: number | undefined;
      for (const s of [r.seq + 1, r.seq - 1, ...rows.map((x) => x.seq), rows.length + 1]) {
        if (s !== r.seq && eq(hashEvent(r.prevHash, { ...r, seq: s }), r.hash)) {
          origSeq = s;
          break;
        }
      }
      if (origSeq === undefined) return fail('modified', 'content does not match its hash');
      if (linked !== undefined && linked > i)
        return fail('reordered', `event from seq ${origSeq} now sits at ${r.seq}`);
      if (origSeq === r.seq + 1)
        return fail('missing', `event renumbered from ${origSeq}: an earlier event was deleted`);
      if (origSeq === r.seq - 1)
        return fail(
          'inserted',
          `event renumbered from ${origSeq}: a foreign event sits before it`,
          r.seq - 1,
        );
      return fail('reordered', `event from seq ${origSeq} now sits at ${r.seq}`);
    }

    if (!eq(r.prevHash, prev)) {
      if (linked !== undefined && linked > i)
        return fail('reordered', `links to later seq ${rows[linked]!.seq}`);
      if (linked !== undefined && linked < i - 1)
        return fail(
          'inserted',
          `links to seq ${rows[linked]!.seq}; event(s) after it are foreign`,
          rows[linked + 1]!.seq,
        );
      if (i === 0) return fail('missing', 'first event does not link to genesis');
      // previous row is self-consistent but is not the one this row was chained to:
      // it was altered and re-hashed.
      return fail('modified', 'event was altered and re-hashed', rows[i - 1]!.seq);
    }
    prev = r.hash;
    expectedSeq++;
  }

  const last = rows[rows.length - 1];
  if (anchor) {
    if (!last || last.seq < anchor.seq)
      return {
        ok: false,
        count: rows.length,
        brokenSeq: (last?.seq ?? 0) + 1,
        kind: 'missing',
        detail: `anchor expects seq ${anchor.seq}; chain ends at ${last?.seq ?? 0}`,
      };
    const atAnchor = rows[anchor.seq - 1]!;
    if (toHex(atAnchor.hash) !== anchor.hash)
      return {
        ok: false,
        count: rows.length,
        brokenSeq: anchor.seq,
        kind: 'modified',
        detail: 'chain was rewritten: hash at anchor seq differs from the recorded anchor',
      };
  }
  return { ok: true, count: rows.length, head: last ? { seq: last.seq, hash: toHex(last.hash) } : null };
}
