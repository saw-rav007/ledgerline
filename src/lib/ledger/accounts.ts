/** Chart of accounts. Per-payer sub-accounts are `<code>:<payerId>`. [lead] */
import type { AccountType } from '@/lib/db/schema/ledger';

export const ACC = {
  bank: '1000',
  clearing: (payerId: string) => `1100:${payerId}`,
  ar: (payerId: string) => `1200:${payerId}`,
  patientAr: '1300',
  suspense: '1900',
  recoupPayable: '2100',
  revenue: '4000',
  contractual: '4100',
  denials: '4200',
} as const;

export interface AccountDef {
  code: string;
  name: string;
  type: AccountType;
}

export function chartOfAccounts(payers: readonly { id: string; name: string }[]): AccountDef[] {
  const fixed: AccountDef[] = [
    { code: ACC.bank, name: 'Bank', type: 'asset' },
    { code: ACC.patientAr, name: 'Patient A/R', type: 'asset' },
    { code: ACC.suspense, name: 'Suspense', type: 'asset' },
    { code: ACC.recoupPayable, name: 'Recoupments payable', type: 'liability' },
    { code: ACC.revenue, name: 'Revenue', type: 'revenue' },
    { code: ACC.contractual, name: 'Contractual adjustments', type: 'contra_revenue' },
    { code: ACC.denials, name: 'Denials', type: 'contra_revenue' },
  ];
  const perPayer = payers.flatMap((p) => [
    { code: ACC.clearing(p.id), name: `Payer clearing: ${p.name}`, type: 'asset' as const },
    { code: ACC.ar(p.id), name: `A/R: ${p.name}`, type: 'asset' as const },
  ]);
  return [...fixed, ...perPayer].sort((a, b) => a.code.localeCompare(b.code));
}
