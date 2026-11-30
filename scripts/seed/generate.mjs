// 835-lite uses one ST..SE transaction per payer and date. Each segment ends in ~ and LF,
// with * between elements and : between composite parts. ST/BPR/TRN/DTM*405/N1*PR/N1*PE
// introduce the transaction. Each CLP has an NM1*QC token, DTM*232 service date, CAS adjustments
// and one SVC*HC:<CPT>. Optional PLB*<provider>*<date>*WO:<claim>*<amount> follows the claims.
// BPR02 is the sum of signed CLP04 amounts less PLB takebacks. SE counts segments including ST
// and SE. Money is rendered as signed decimal text only at export. See fixtures/sample/FORMAT.md.

import { mulberry32 } from './rng.mjs';
import { injectScenarios } from './scenarios.mjs';

const TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const DAY_MS = 86400000;

const pad = (value, length) => String(value).padStart(length, '0');
const sum = (rows, amount) => rows.reduce((total, row) => total + amount(row), 0);
const csv = (header, lines) => [header, ...lines, ''].join('\n');

function decimal(cents) {
  const magnitude = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.trunc(magnitude / 100)}.${pad(magnitude % 100, 2)}`;
}

function calendar(startDate, days) {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const date = (day) => new Date(start + day * DAY_MS).toISOString().slice(0, 10);
  const isBusinessDay = (day) => {
    const weekday = new Date(start + day * DAY_MS).getUTCDay();
    return weekday >= 1 && weekday <= 5;
  };

  function shift(day, businessDays) {
    const direction = Math.sign(businessDays);
    for (let remaining = Math.abs(businessDays); remaining > 0;) {
      day += direction;
      if (isBusinessDay(day)) remaining--;
    }
    return day;
  }

  const serviceDays = Array.from({ length: days }, (_, day) => day).filter(isBusinessDay);
  return { date, isBusinessDay, shift, serviceDays, lastDay: days - 1 };
}

function makeCharges(config, clock, rng, newToken) {
  const patients = Array.from({ length: config.patients }, () => ({
    token: newToken(),
    payer: rng.pick(config.payers),
  }));
  const count = config.claimsPerDay * config.days;
  const slots = Array.from({ length: count }, (_, index) => patients[index]);
  const scheduled = rng.shuffled(slots);
  const used = new Set();

  return scheduled.map((patient, index) => {
    const day = clock.serviceDays[Math.floor((index * clock.serviceDays.length) / count)];
    const available = (token) => config.cpts.filter(({ code }) => !used.has(`${token}/${day}/${code}`));
    patient ??= rng.pick(patients);
    let cpts = available(patient.token);
    while (cpts.length === 0) {
      patient = rng.pick(patients);
      cpts = available(patient.token);
    }
    const { code: cpt, billedCents } = rng.pick(cpts);
    const clinic = rng.pick(config.clinics);
    used.add(`${patient.token}/${day}/${cpt}`);
    return {
      id: `MR${clinic.id.slice(-1)}${pad(index + 1, 6)}`,
      patientToken: patient.token,
      payer: patient.payer,
      clinic,
      day,
      cpt,
      billedCents,
    };
  });
}

function makeEras(charges, config, clock, rng) {
  const byDateAndPayer = new Map();
  for (const charge of charges) {
    const { payer, billedCents } = charge;
    const possibleDays = Array.from({ length: 15 }, (_, index) => charge.day + 7 + index);
    const day = rng.pick(possibleDays.filter(clock.isBusinessDay));
    if (day > clock.lastDay) continue;

    const key = `${day}/${payer.id}`;
    if (!byDateAndPayer.has(key)) {
      byDateAndPayer.set(key, {
        day,
        payer,
        claims: [],
        takebacks: [],
        get totalCents() {
          return sum(this.claims, (claim) => claim.paidCents) - sum(this.takebacks, (plb) => plb.cents);
        },
      });
    }
    const allowed = Math.floor((billedCents * payer.allowedPerMille) / 1000);
    const patientCents = rng.chance(config.coinsuranceChance)
      ? Math.floor((allowed * config.coinsurancePerMille) / 1000)
      : 0;
    const adjustments = [['CO', '45', billedCents - allowed]];
    if (patientCents > 0) adjustments.push(['PR', '2', patientCents]);
    byDateAndPayer.get(key).claims.push({
      charge,
      claimId: charge.id,
      patientToken: charge.patientToken,
      dos: charge.day,
      status: '1',
      billedCents,
      paidCents: allowed - patientCents,
      patientCents,
      adjustments,
    });
  }

  const eras = [...byDateAndPayer.values()].sort(
    (a, b) => a.day - b.day || a.payer.id.localeCompare(b.payer.id),
  );
  return eras.map((era, index) =>
    Object.assign(era, {
      trace: `EFT${era.payer.id.slice(-1)}${pad(index + 1, 7)}`,
      control: pad(index + 1, 4),
      fileName: `era_${era.payer.id}_${clock.date(era.day)}.835`,
      postedDay: clock.shift(era.day, rng.int(1, 2)),
    }),
  );
}

function printEra(era, clock) {
  const { payer, claims, control, trace } = era;
  const compactDate = (day) => clock.date(day).replaceAll('-', '');
  const paidDate = compactDate(era.day);
  const providerId = claims[0].charge.clinic.providerId;
  const segments = [
    `ST*835*${control}`,
    `BPR*I*${decimal(era.totalCents)}*C*ACH*CCP*****${payer.taxId}******${paidDate}`,
    `TRN*1*${trace}*${payer.taxId}`,
    `DTM*405*${paidDate}`,
    `N1*PR*${payer.name}*XV*${payer.id}`,
    `N1*PE*MAPLE ROW PHYSIO*XX*${providerId}`,
  ];
  for (const [index, claim] of claims.entries()) {
    const { claimId, status, billedCents, paidCents, patientCents, patientToken, dos, adjustments } = claim;
    segments.push(
      `CLP*${claimId}*${status}*${decimal(billedCents)}*${decimal(paidCents)}*${decimal(patientCents)}*12*PC${control}${pad(index + 1, 4)}`,
      `NM1*QC*1*******MI*${patientToken}`,
      `DTM*232*${compactDate(dos)}`,
      ...adjustments.map(([group, reason, cents]) => `CAS*${group}*${reason}*${decimal(cents)}`),
      `SVC*HC:${claim.charge.cpt}*${decimal(billedCents)}*${decimal(paidCents)}`,
    );
  }
  for (const { claimId, cents } of era.takebacks) {
    segments.push(`PLB*${providerId}*${paidDate}*WO:${claimId}*${decimal(cents)}`);
  }
  segments.push(`SE*${segments.length + 1}*${control}`);
  return `${segments.join('~\n')}~\n`;
}

export function generate(config) {
  const clock = calendar(config.startDate, config.days);
  const rng = mulberry32(config.seed);
  const usedTokens = new Set();
  function newToken() {
    let token;
    do {
      token = 'PT' + Array.from({ length: 8 }, () => rng.pick(TOKEN_ALPHABET)).join('');
    } while (usedTokens.has(token));
    usedTokens.add(token);
    return token;
  }

  const charges = makeCharges(config, clock, rng, newToken);
  const eras = makeEras(charges, config, clock, rng);
  const { deposits, errors } = injectScenarios(eras, charges.length, config, clock, rng, newToken);

  const eraFiles = eras.flatMap((era) => {
    const file = { name: era.fileName, content: printEra(era, clock) };
    return era.resendName ? [file, { ...file, name: era.resendName }] : [file];
  });

  const midpoint = Math.floor(config.days / 2);
  const orderedDeposits = [...deposits].sort((a, b) => a.day - b.day || a.bankRef.localeCompare(b.bankRef));
  const bankCsvFiles = [
    [0, Math.min(midpoint + 1, clock.lastDay)],
    [Math.max(0, midpoint - 2), clock.lastDay],
  ].map(([first, last]) => ({
    name: `bank_${clock.date(first)}_${clock.date(last)}.csv`,
    content: csv(
      'date,amount,description,bank_ref',
      orderedDeposits
        .filter(({ day }) => day >= first && day <= last)
        .map(
          ({ day, cents, description, bankRef }) =>
            `${clock.date(day)},${decimal(cents)},"${description.replaceAll('"', '""')}",${bankRef}`,
        ),
    ),
  }));

  const chargesCsv = {
    name: 'charges.csv',
    content: csv(
      'claim_id,patient_token,dos,cpt,billed,payer_id',
      charges.map(
        (charge) =>
          `${charge.id},${charge.patientToken},${clock.date(charge.day)},${charge.cpt},${decimal(charge.billedCents)},${charge.payer.id}`,
      ),
    ),
  };

  const remitClaimCharge = eras.flatMap(({ trace, claims }) =>
    claims.flatMap((claim, clpIndex) =>
      claim.external
        ? []
        : [{ trace, clpIndex, remitClaimId: claim.claimId, chargeClaimId: claim.charge.id }],
    ),
  );
  const depositRemit = deposits.flatMap(({ bankRef, matches }) =>
    matches.map(({ trace }) => ({ bankRef, trace })),
  );
  const expectedExceptions = errors.flatMap(({ id, expected }) => {
    const { outcome, exceptionType, bankRef, trace, claimId } = expected;
    if (outcome !== 'exception') return [];
    const ref = {};
    if (bankRef) ref.bankRef = bankRef;
    if (trace) ref.trace = trace;
    if (claimId) ref.claimId = claimId;
    return [{ type: exceptionType, ref, errorId: id }];
  });

  return {
    bankCsvFiles,
    eraFiles,
    chargesCsv,
    groundTruth: {
      seed: config.seed,
      generatedBy: 'scripts/seed',
      synthetic: true,
      config: structuredClone(config),
      counts: {
        charges: charges.length,
        remitClaims: sum(eras, (era) => era.claims.length),
        eras: eras.length,
        bankLines: deposits.length,
        bankFiles: bankCsvFiles.length,
        eraFiles: eraFiles.length,
      },
      totals: {
        billedCents: sum(charges, (charge) => charge.billedCents),
        paidCents: sum(eras, (era) => era.totalCents),
        depositedCents: sum(deposits, (deposit) => deposit.cents),
      },
      links: { depositRemit, remitClaimCharge },
      errors,
      openClaims: charges.length - new Set(remitClaimCharge.map(({ chargeClaimId }) => chargeClaimId)).size,
      expectedExceptions,
    },
  };
}
