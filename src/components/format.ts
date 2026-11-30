import { PAYERS } from '@/lib/ingest/payers';
import { cents, formatCents } from '@/lib/money';

export const money = (amount: number) => formatCents(cents(amount));
export const score = (basisPoints: number) => (basisPoints / 100).toFixed(1) + '%';
export const label = (name: string) => name.replaceAll('_', ' ').toLowerCase();
export const payer = (id: string | null) => PAYERS.find((item) => item.id === id)?.name ?? id ?? 'Unknown';
export const utc = (date: Date) => date.toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
export const claimStatus = (status: string) => (status === '22' ? '22 · Reversal' : status);

const descriptions: Record<string, string> = {
  trace: 'Trace numbers agree',
  amountExact: 'Amounts agree exactly',
  dateDeltaBusinessDays: 'Business days between deposit and ERA',
  maxDateDeltaBusinessDays: 'Largest gap in business days between deposit and ERA',
  splitParts: 'Deposits in the split payment',
  sumExact: 'Split deposit total agrees with the ERA',
  eras: 'ERAs included in the match',
  samePayer: 'Payers agree',
  manual: 'Match confirmed manually',
  claimIdExact: 'Claim IDs agree',
  patientToken: 'Patient tokens agree',
  dos: 'Service dates agree',
  cpt: 'Procedure codes agree',
};
const binary = new Set([
  'trace',
  'amountExact',
  'sumExact',
  'samePayer',
  'manual',
  'claimIdExact',
  'patientToken',
  'dos',
  'cpt',
]);

export function describeComponents(components: unknown) {
  return Object.entries((components ?? {}) as Record<string, unknown>)
    .filter(([, value]) => typeof value === 'number')
    .map(
      ([key, value]) =>
        (descriptions[key] ?? label(key)) +
        ' (' +
        (binary.has(key) ? (value === 1 ? 'yes' : 'no') : String(value)) +
        ')',
    )
    .join(', ');
}
