export const CONFIG = {
  seed: 20261130,
  startDate: '2026-09-01',
  days: 60,
  clinics: [
    { id: 'C1', name: 'Maple Row Physio – Northside', providerId: '9900000001' },
    { id: 'C2', name: 'Maple Row Physio – Riverside', providerId: '9900000002' },
    { id: 'C3', name: 'Maple Row Physio – Eastgate', providerId: '9900000003' },
  ],
  payers: [
    { id: 'P01', name: 'NORTHWIND HEALTH PLAN', taxId: '1900000001', allowedPerMille: 720 },
    { id: 'P02', name: 'BLUE HARBOR MUTUAL', taxId: '1900000002', allowedPerMille: 650 },
    { id: 'P03', name: 'CEDARLINE INSURANCE', taxId: '1900000003', allowedPerMille: 800 },
  ],
  claimsPerDay: 85, // Calendar-day average. All visits are scheduled on weekdays.
  patients: 1800,
  cpts: [
    { code: '97110', billedCents: 15000 },
    { code: '97140', billedCents: 13500 },
    { code: '97112', billedCents: 12500 },
    { code: '97530', billedCents: 14500 },
    { code: '97161', billedCents: 22000 },
    { code: '97162', billedCents: 26000 },
    { code: '97035', billedCents: 6500 },
    { code: '97014', billedCents: 5500 },
  ],
  coinsurancePerMille: 200,
  coinsuranceChance: 0.3,
  errorRates: {
    // Fractions target the full charge population, except unknown claims, which target remit CLPs.
    partial_payment: { rate: 0.02 },
    denial: { rate: 0.03 },
    reversal: { rate: 0.01 },
    unknown_claim: { rate: 0.005, minimum: 10 }, // Combined total, split between both variants.
    duplicate_era_file: { count: 2 },
    duplicate_bank_line: { count: 6 },
    lump_deposit: { count: 5 },
    split_deposit: { count: 4 },
    recoupment: { count: 6 },
    amount_mismatch: { count: 5 },
    late_era: { count: 6 },
    orphan_deposit: { count: 3 },
    missing_deposit: { count: 3 },
    ambiguous_deposit: { count: 3 },
    late_deposit_outside_window: { count: 'all' }, // ERA's scheduled posting day falls outside the window.
  },
};
