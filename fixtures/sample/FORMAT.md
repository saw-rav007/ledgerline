# Ledgerline synthetic fixtures

`npm run seed` regenerates these UTF-8 files with LF line endings. Maple Row Physio and the
payers are fictional. Patient tokens are seeded identifiers without names or other PHI.

## CSV exports

- `charges.csv` has the columns `claim_id,patient_token,dos,cpt,billed,payer_id`. Each row is one
  CPT line with a unique claim ID and a unique `(patient_token, dos, cpt)` combination.
- The two `bank_*.csv` files have the columns `date,amount,description,bank_ref`. The four dates
  common to both export windows repeat every covered row byte for byte. A duplicate payment
  has its own `bank_ref` and survives overlap deduplication.
- Dates are `YYYY-MM-DD`. Amounts use two decimal places, with a leading `-` for negative values.
  Deposits are positive. The quoted ACH description ends with `TRN*1*<trace>*<payer taxId>\`
  for traced payments or `BATCH` for untraced payments. The backslash is a literal character.

## 835-lite

Each transaction is delimited by `ST` and `SE`. A file may contain several transactions.
Each segment ends with `~` followed by LF. `*` separates elements and `:` separates parts of
a composite. Dates are `YYYYMMDD` and amounts are signed decimals with exactly two places.

```text
ST*835*<control>~
BPR*I*<total paid>*C*ACH*CCP*****<payer taxId>******<paid date>~
TRN*1*<trace>*<payer taxId>~
DTM*405*<paid date>~
N1*PR*<payer name>*XV*<payer id>~
N1*PE*MAPLE ROW PHYSIO*XX*<fictional provider id>~
CLP*<claim id>*<status>*<billed>*<paid>*<patient resp>*12*<payer claim control no>~
NM1*QC*1*******MI*<patient token>~
DTM*232*<service date>~
CAS*<group>*<reason>*<amount>~
SVC*HC:<cpt>*<billed>*<paid>~
PLB*<provider id>*<paid date>*WO:<ref claim id>*<amount>~
SE*<segment count>*<control>~
```

`control` has four digits. `SE` counts all segments from `ST` through `SE`. `CLP` through `SVC`
repeat for each claim, with one `CAS` segment per adjustment. The sample uses CO-45 for contractual
adjustments, CO-50 for denials, PR-1 for deductibles and PR-2 for coinsurance. CLP statuses `1`,
`4` and `22` identify payments, denials and reversals. A reversal carries the exact signed inverse
of the prior CLP and its adjustments, followed by the corrected CLP. Group-level ERAs can cover
charges from multiple clinics and use the first claim’s clinic identifier for `N1*PE` and `PLB`.
`PLB` is optional. A positive PLB takeback reduces BPR02 below the sum of signed CLP04 amounts.
The paid date identifies the ERA’s date. The bank file records the actual posting date.

## Ground truth

`../ground-truth.json` records unique transactions and bank rows, true links, open charges,
expected exceptions and error rates. `paidCents` sums unique BPR02 amounts after PLB takebacks.
`depositedCents` sums bank credits after overlap deduplication, including injected duplicate
payments. `clpIndex` is the zero-based position within a transaction and identifies reversal and
corrected rows independently. `openClaims` counts charges with no corresponding CLP by the end of
the export window. Ambiguous credits record the two candidates and the intended trace in the error
record. Either candidate may produce an optional `UNMATCHED_REMIT` exception.

Configured counts are documented in `scripts/seed/config.mjs`. Claim-level errors use disjoint
claims and can share their otherwise normal remit. Reversals and recoupments use normally settled
ERAs, with no other error types on those transactions. Banking scenarios use disjoint groups of
ERAs. Lump and ambiguous deposits are checked against all same-payer ERAs without a traced credit
within three business days of the deposit, using subsets of up to six ERAs.
