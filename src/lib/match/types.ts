import type { Cents } from '@/lib/money';

export type ExceptionType =
  | 'UNMATCHED_DEPOSIT'
  | 'UNMATCHED_REMIT'
  | 'AMOUNT_MISMATCH'
  | 'UNKNOWN_CLAIM'
  | 'DUPLICATE_PAYMENT'
  | 'RECOUPMENT'
  | 'AMBIGUOUS_MATCH';

export interface MatchDraft {
  kind: 'deposit_remit' | 'remit_claim_charge';
  leftId: string;
  rightId: string;
  /** basis points 0..10000 */
  score: number;
  method: string;
  components: Record<string, number>;
}

export interface ExceptionDraft {
  type: ExceptionType;
  /** stable identity: re-running detection yields the same key (and id) */
  key: string;
  /** $ impact in cents (≥ 0) */
  amountCents: Cents;
  refs: Record<string, unknown>;
  suggestion: Record<string, unknown>[];
}
