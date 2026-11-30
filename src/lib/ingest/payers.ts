export const PAYERS: readonly { id: string; name: string; taxId: string }[] = [
  { id: 'P01', name: 'NORTHWIND HEALTH PLAN', taxId: '1900000001' },
  { id: 'P02', name: 'BLUE HARBOR MUTUAL', taxId: '1900000002' },
  { id: 'P03', name: 'CEDARLINE INSURANCE', taxId: '1900000003' },
];

export function payerFromDescription(desc: string): string | null {
  const upper = desc.toUpperCase();
  return (
    PAYERS.find((payer) => upper.includes(payer.name))?.id ??
    PAYERS.find((payer) => desc.includes(payer.taxId))?.id ??
    null
  );
}

export function payerFromTaxId(taxId: string): string | null {
  return PAYERS.find((payer) => payer.taxId === taxId)?.id ?? null;
}
