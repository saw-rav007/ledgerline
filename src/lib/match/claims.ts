/**
 * ERA claim ↔ practice charge matching. Pure. [lead]
 *   1. claim id exact                         → claim_id          (10000)
 *   2. patient token + DOS + CPT, unique      → patient_dos_cpt   (9000)
 *   3. fallback key hits several charges      → AMBIGUOUS_MATCH (never auto-pick)
 *   4. nothing                                → UNKNOWN_CLAIM (cash held in suspense)
 */
import { type Cents } from '@/lib/money';
import type { ExceptionDraft, MatchDraft } from './types';

export interface RemitClaimCand {
  id: string;
  trace: string;
  clpIndex: number;
  claimId: string;
  patientToken: string | null;
  dos: string | null;
  cpt: string | null;
  paidCents: Cents;
  statusCode: string;
}

export interface ChargeCand {
  id: string;
  claimId: string;
  patientToken: string;
  dos: string;
  cpt: string;
  billedCents: Cents;
}

export interface ClaimMatchResult {
  matches: MatchDraft[];
  exceptions: ExceptionDraft[];
  /** remit claim id → matched charge */
  chargeFor: Map<string, ChargeCand>;
}

const fallbackKey = (t: string | null, d: string | null, c: string | null) =>
  t && d && c ? `${t}|${d}|${c}` : null;

export function matchClaims(remitClaims: RemitClaimCand[], charges: ChargeCand[]): ClaimMatchResult {
  const byClaimId = new Map(charges.map((c) => [c.claimId, c]));
  const byFallback = new Map<string, ChargeCand[]>();
  const byPatient = new Map<string, ChargeCand[]>();
  for (const c of charges) {
    const k = fallbackKey(c.patientToken, c.dos, c.cpt)!;
    byFallback.set(k, [...(byFallback.get(k) ?? []), c]);
    byPatient.set(c.patientToken, [...(byPatient.get(c.patientToken) ?? []), c]);
  }

  const matches: MatchDraft[] = [];
  const exceptions: ExceptionDraft[] = [];
  const chargeFor = new Map<string, ChargeCand>();
  const refs = (rc: RemitClaimCand) => ({
    remitClaimId: rc.id,
    trace: rc.trace,
    clpIndex: rc.clpIndex,
    claimId: rc.claimId,
    patientToken: rc.patientToken,
    dos: rc.dos,
    cpt: rc.cpt,
  });

  for (const rc of remitClaims) {
    const exact = byClaimId.get(rc.claimId);
    if (exact) {
      matches.push({
        kind: 'remit_claim_charge',
        leftId: rc.id,
        rightId: exact.id,
        score: 10000,
        method: 'claim_id',
        components: { claimIdExact: 1 },
      });
      chargeFor.set(rc.id, exact);
      continue;
    }
    const k = fallbackKey(rc.patientToken, rc.dos, rc.cpt);
    const hits = k ? (byFallback.get(k) ?? []) : [];
    if (hits.length === 1) {
      const c = hits[0]!;
      matches.push({
        kind: 'remit_claim_charge',
        leftId: rc.id,
        rightId: c.id,
        score: 9000,
        method: 'patient_dos_cpt',
        components: { claimIdExact: 0, patientToken: 1, dos: 1, cpt: 1 },
      });
      chargeFor.set(rc.id, c);
      continue;
    }
    if (hits.length > 1) {
      exceptions.push({
        type: 'AMBIGUOUS_MATCH',
        key: `AMBIGUOUS_MATCH:claim:${rc.trace}:${rc.clpIndex}`,
        amountCents: rc.paidCents,
        refs: refs(rc),
        suggestion: hits.map((c, i) => ({
          rank: i + 1,
          action: 'link_charge',
          chargeId: c.id,
          claimId: c.claimId,
          score: 9000,
        })),
      });
      continue;
    }
    const samePatient = rc.patientToken ? (byPatient.get(rc.patientToken) ?? []) : [];
    exceptions.push({
      type: 'UNKNOWN_CLAIM',
      key: `UNKNOWN_CLAIM:${rc.trace}:${rc.clpIndex}`,
      amountCents: rc.paidCents,
      refs: refs(rc),
      suggestion: samePatient.slice(0, 5).map((c, i) => ({
        rank: i + 1,
        action: 'link_charge',
        chargeId: c.id,
        claimId: c.claimId,
        score: 5000 + (c.dos === rc.dos ? 2000 : 0) + (c.cpt === rc.cpt ? 2000 : 0),
      })),
    });
  }
  return { matches, exceptions, chargeFor };
}
