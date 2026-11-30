/**
 * Posting rules: source records → balanced journal entry specs. Pure, no DB. [lead]
 *
 *   Charge imported          Dr A/R:payer            / Cr Revenue               (billed)
 *   ERA claim paid           Dr Payer clearing       / Cr A/R:payer             (paid)
 *     CO / OA / PI adj.      Dr Contractual adj.     / Cr A/R:payer
 *     PR (patient resp.)     Dr Patient A/R          / Cr A/R:payer
 *     denial (status 4)      Dr Denials              / Cr A/R:payer             (CO amounts)
 *   ERA claim, unknown claim Dr Payer clearing       / Cr Suspense              (paid; adj. wait for resolve)
 *   Reversal (status 22)     exact mirror of the prior posting for that claim
 *   PLB recoupment           Dr A/R:payer (reopen)   / Cr Payer clearing
 *   Deposit, matched         Dr Bank                 / Cr Payer clearing (Σ matched ERAs' payer)
 *   Deposit, unmatched       Dr Bank                 / Cr Suspense  (+ exception)
 *   Deposit matched later    Dr Suspense             / Cr Payer clearing        (reclass)
 *
 * A negative amount posts to the opposite side, so a negative ERA line mirrors a positive one.
 * Every spec carries an idempotency key derived from the source identity, so replays no-op.
 */
import { type Cents, cents } from '@/lib/money';
import type { EntryKind } from '@/lib/db/schema/ledger';
import { ACC } from './accounts';

export interface LineSpec {
  account: string;
  debit: Cents;
  credit: Cents;
}

export interface EntrySpec {
  idempotencyKey: string;
  kind: EntryKind;
  occurredOn: string;
  sourceRef: string;
  memo: string;
  lines: LineSpec[];
}

export class PostingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PostingError';
  }
}

/** A movement: positive = debit `dr` / credit `cr`; negative flips sides. */
type Move = [dr: string, cr: string, amount: Cents];

/** Net the movements per account and emit one line per non-zero account balance. */
export function netLines(moves: Move[]): LineSpec[] {
  const net = new Map<string, number>();
  for (const [dr, cr, amt] of moves) {
    net.set(dr, (net.get(dr) ?? 0) + amt);
    net.set(cr, (net.get(cr) ?? 0) - amt);
  }
  const lines: LineSpec[] = [];
  for (const [account, v] of [...net.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (v > 0) lines.push({ account, debit: cents(v), credit: cents(0) });
    else if (v < 0) lines.push({ account, debit: cents(0), credit: cents(-v) });
  }
  return lines;
}

export function assertBalanced(spec: EntrySpec): void {
  let d = 0;
  let c = 0;
  for (const l of spec.lines) {
    if (l.debit < 0 || l.credit < 0 || (l.debit === 0) === (l.credit === 0))
      throw new PostingError(`${spec.idempotencyKey}: each line needs exactly one positive side`);
    d += l.debit;
    c += l.credit;
  }
  if (spec.lines.length < 2) throw new PostingError(`${spec.idempotencyKey}: needs ≥ 2 lines`);
  if (d !== c) throw new PostingError(`${spec.idempotencyKey}: unbalanced ${d} ≠ ${c}`);
}

function build(base: Omit<EntrySpec, 'lines'>, moves: Move[]): EntrySpec | null {
  const lines = netLines(moves);
  if (lines.length === 0) return null; // nothing moves (e.g. a 0.00 claim with no adjustments)
  const spec = { ...base, lines };
  assertBalanced(spec);
  return spec;
}

// ---------------------------------------------------------------------------------------------

export interface ChargeInput {
  lineSha256: string;
  claimId: string;
  dos: string;
  payerId: string;
  billedCents: Cents;
}

export function postCharge(c: ChargeInput): EntrySpec | null {
  return build(
    {
      idempotencyKey: `charge:${c.lineSha256}`,
      kind: 'charge',
      occurredOn: c.dos,
      sourceRef: c.claimId,
      memo: `Charge ${c.claimId}`,
    },
    [[ACC.ar(c.payerId), ACC.revenue, c.billedCents]],
  );
}

export interface AdjustmentInput {
  groupCode: string; // CO | PR | OA | PI | CR
  reasonCode: string;
  amountCents: Cents;
}

export interface RemitClaimInput {
  /** stable source identity: ERA trace + CLP position */
  trace: string;
  clpIndex: number;
  payerId: string;
  paidOn: string;
  claimIdAsSent: string;
  /** charge claim id the matcher resolved, or null if unknown */
  chargeClaimId: string | null;
  statusCode: string;
  paidCents: Cents;
  adjustments: AdjustmentInput[];
}

export const remitClaimKey = (trace: string, clpIndex: number) => `remit:${trace}:${clpIndex}`;

export const isReversal = (statusCode: string) => statusCode === '22';
export const isDenial = (statusCode: string) => statusCode === '4';

/**
 * Adjudication posting. For status 22 prefer `postReversal` with the prior posting's lines.
 */
export function postRemitClaim(r: RemitClaimInput): EntrySpec | null {
  const base = {
    idempotencyKey: remitClaimKey(r.trace, r.clpIndex),
    occurredOn: r.paidOn,
    memo: `ERA ${r.trace} claim ${r.claimIdAsSent} status ${r.statusCode}`,
  };
  if (r.chargeClaimId === null) {
    // Unknown claim: hold the cash in suspense until someone links it (UNKNOWN_CLAIM).
    return build({ ...base, kind: 'remit_unknown_claim', sourceRef: r.claimIdAsSent }, [
      [ACC.clearing(r.payerId), ACC.suspense, r.paidCents],
    ]);
  }
  // Status 22 without a prior posting on file: its amounts are the negatives of the original,
  // so the generic moves mirror it. With the prior posting available, use postReversal.
  const kind = isReversal(r.statusCode) ? 'remit_reversal' : 'remit_claim';
  return build({ ...base, kind, sourceRef: r.chargeClaimId }, remitClaimMoves(r));
}

export function remitClaimMoves(
  r: Pick<RemitClaimInput, 'payerId' | 'statusCode' | 'paidCents' | 'adjustments'>,
): Move[] {
  const ar = ACC.ar(r.payerId);
  const moves: Move[] = [[ACC.clearing(r.payerId), ar, r.paidCents]];
  for (const a of r.adjustments) {
    if (a.groupCode === 'PR') moves.push([ACC.patientAr, ar, a.amountCents]);
    else moves.push([isDenial(r.statusCode) ? ACC.denials : ACC.contractual, ar, a.amountCents]);
  }
  return moves;
}

/** Exact reversing entry of a prior posting: same accounts and amounts, sides swapped. */
export function postReversal(
  r: Pick<RemitClaimInput, 'trace' | 'clpIndex' | 'paidOn' | 'claimIdAsSent'>,
  prior: { idempotencyKey: string; sourceRef: string; lines: LineSpec[] },
): EntrySpec {
  const spec: EntrySpec = {
    idempotencyKey: remitClaimKey(r.trace, r.clpIndex),
    kind: 'remit_reversal',
    occurredOn: r.paidOn,
    sourceRef: prior.sourceRef,
    memo: `Reversal (CLP 22) in ERA ${r.trace} of ${prior.idempotencyKey}`,
    lines: prior.lines
      .map((l) => ({ account: l.account, debit: l.credit, credit: l.debit }))
      .sort((a, b) => a.account.localeCompare(b.account)),
  };
  assertBalanced(spec);
  return spec;
}

export interface PlbInput {
  trace: string;
  plbIndex: number;
  payerId: string;
  paidOn: string;
  refClaimId: string | null;
  /** X12 convention: positive = takeback that reduced the payment */
  amountCents: Cents;
}

export function postPlb(p: PlbInput): EntrySpec | null {
  return build(
    {
      idempotencyKey: `plb:${p.trace}:${p.plbIndex}`,
      kind: 'plb_recoupment',
      occurredOn: p.paidOn,
      sourceRef: p.refClaimId ?? p.trace,
      memo: `PLB recoupment in ERA ${p.trace}${p.refClaimId ? ` for ${p.refClaimId}` : ''}`,
    },
    [[ACC.ar(p.payerId), ACC.clearing(p.payerId), p.amountCents]],
  );
}

export interface DepositInput {
  lineSha256: string;
  bankRef: string;
  postedOn: string;
  amountCents: Cents;
}

export const depositKey = (lineSha256: string) => `deposit:${lineSha256}`;

/** Bank is debited exactly once per deposit; the credit goes to clearing if matched, else suspense. */
export function postDeposit(d: DepositInput, matchedPayerId: string | null): EntrySpec | null {
  return build(
    {
      idempotencyKey: depositKey(d.lineSha256),
      kind: matchedPayerId ? 'deposit' : 'deposit_suspense',
      occurredOn: d.postedOn,
      sourceRef: d.bankRef,
      memo: matchedPayerId ? `Deposit ${d.bankRef} matched` : `Deposit ${d.bankRef} unmatched → suspense`,
    },
    [[ACC.bank, matchedPayerId ? ACC.clearing(matchedPayerId) : ACC.suspense, d.amountCents]],
  );
}

/** A deposit that sat in suspense is matched later: move it to the payer clearing account. */
export function postSuspenseReclass(d: DepositInput, payerId: string, on: string): EntrySpec | null {
  return build(
    {
      idempotencyKey: `reclass:${d.lineSha256}`,
      kind: 'suspense_reclass',
      occurredOn: on,
      sourceRef: d.bankRef,
      memo: `Deposit ${d.bankRef} matched after suspense`,
    },
    [[ACC.suspense, ACC.clearing(payerId), d.amountCents]],
  );
}

/** Resolve actions build their own moves; this keeps the key/kind conventions in one place. */
export function postResolve(
  exceptionId: string,
  action: string,
  occurredOn: string,
  sourceRef: string,
  memo: string,
  moves: Move[],
): EntrySpec | null {
  return build(
    { idempotencyKey: `resolve:${exceptionId}:${action}`, kind: 'resolve', occurredOn, sourceRef, memo },
    moves,
  );
}

export type { Move };
