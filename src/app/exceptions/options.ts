import type { ResolveInput } from '@/lib/exceptions/resolve';
import type { ExceptionRow } from '@/lib/queries/exceptions';
import { describeComponents, label, money, score } from '@/components/format';

type SimpleAction = Extract<ResolveInput, { action: 'accept_for_remit' | 'refund_payable' | 'write_off' }>;

const simpleActions = new Map<string, { action: SimpleAction['action']; text: string }>([
  ['AMOUNT_MISMATCH', { action: 'accept_for_remit', text: 'Accept amount for ERA' }],
  ['DUPLICATE_PAYMENT', { action: 'refund_payable', text: 'Record refund payable' }],
  ['RECOUPMENT', { action: 'write_off', text: 'Write off recoupment' }],
]);

export function exceptionOptions(row: ExceptionRow) {
  const fixed = simpleActions.get(row.type);
  const offers = row.suggestions.map((s) => {
    const target = s.traces?.join(', ') || s.trace || s.claimId || s.remitIds?.join(', ') || '';
    const components = describeComponents(s.components);
    const description = [
      score(s.score),
      components,
      s.differenceCents === undefined ? '' : money(s.differenceCents) + ' difference',
    ]
      .filter(Boolean)
      .join(' · ');

    let resolve: ResolveInput | undefined;
    let text = s.label ?? [label(s.action), target].filter(Boolean).join(' · ');
    if (
      (row.type === 'UNMATCHED_DEPOSIT' || row.type === 'AMBIGUOUS_MATCH') &&
      row.refs.depositId &&
      s.action === 'match_remits' &&
      s.remitIds?.length
    ) {
      resolve = { action: 'match_remits', remitIds: s.remitIds };
      text = 'Match ERAs ' + target;
    }
    if (
      (row.type === 'UNKNOWN_CLAIM' || row.type === 'AMBIGUOUS_MATCH') &&
      row.refs.remitClaimId &&
      s.action === 'link_charge' &&
      s.chargeId
    ) {
      resolve = { action: 'link_charge', chargeId: s.chargeId };
      text = 'Link charge ' + (s.claimId ?? s.chargeId);
    }
    if (fixed && fixed.action === s.action) {
      text = [fixed.text, target].filter(Boolean).join(' · ');
      resolve = { action: fixed.action };
    }
    return { text, description, resolve };
  });

  const options = offers.flatMap(({ text, description, resolve }) =>
    resolve ? [{ text, description, resolution: JSON.stringify(resolve) }] : [],
  );
  if (fixed && !offers.some(({ resolve }) => resolve?.action === fixed.action)) {
    options.push({ text: fixed.text, description: '', resolution: JSON.stringify({ action: fixed.action }) });
  }
  for (const deposit of row.deposits) {
    options.push({
      text: 'Match deposit ' + deposit.bankRef,
      description: 'Same payer and amount',
      resolution: JSON.stringify({ action: 'match_deposit', depositId: deposit.id }),
    });
  }
  options.push({ text: 'Ignore', description: '', resolution: JSON.stringify({ action: 'ignore' }) });
  return { offers, options };
}
