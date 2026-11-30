import { planTraceless } from './batches.mjs';

function take(items, count, type) {
  if (items.length < count)
    throw new Error(`Too few eligible rows for ${type}: need ${count}, got ${items.length}`);
  return items.slice(0, count);
}

function addDeductible(claim, cents) {
  return {
    ...claim,
    paidCents: claim.paidCents - cents,
    patientCents: claim.patientCents + cents,
    adjustments: [...claim.adjustments, ['PR', '1', cents]],
  };
}

function injectRecoupments(eras, count, rng, record) {
  const candidates = rng.shuffled(eras.filter((era) => !era.scenario));
  for (const era of candidates) {
    if (count === 0) return;
    if (era.scenario) continue;
    const sources = candidates.filter(
      (source) => !source.scenario && source.day < era.day && source.payer === era.payer,
    );
    if (!sources.length) continue;
    const source = rng.pick(sources);
    const prior = rng.pick(source.claims.filter((claim) => claim.paidCents < era.totalCents));
    if (!prior) continue;

    const cents = Math.ceil((prior.paidCents * rng.int(10, 100)) / 100);
    era.takebacks.push({ claimId: prior.claimId, cents });
    era.scenario = 'recoupment';
    source.scenario = 'recoupment_source';
    record('recoupment', 'PLB WO takes back part or all of a prior payment.', {
      outcome: 'exception',
      exceptionType: 'RECOUPMENT',
      trace: era.trace,
      claimId: prior.claimId,
    });
    count--;
  }
  if (count) throw new Error(`Unable to place ${count} more recoupments`);
}

function injectReversals(eras, count, clock, rng, record) {
  const candidates = eras.filter((era) => !era.scenario);
  // Snapshot the first payments before any reversal CLPs are appended to these ERAs.
  const sources = rng
    .shuffled(candidates.filter((era) => era.day <= clock.lastDay - 10))
    .map((era) => ({ era, claims: [...era.claims] }));

  for (const { era, claims } of sources) {
    if (count === 0) return;
    const later = candidates.filter(
      (target) => target.payer === era.payer && target.day - era.day >= 5 && target.day - era.day <= 15,
    );
    if (!later.length) continue;
    const target = rng.pick(later);
    era.scenario = 'reversal';
    target.scenario = 'reversal';
    for (const claim of rng.shuffled(claims).slice(0, Math.min(count, 3))) {
      const reduction = rng.int(
        Math.ceil((claim.paidCents * 5) / 100),
        Math.floor((claim.paidCents * 15) / 100),
      );
      target.claims.push(
        {
          ...claim,
          status: '22',
          billedCents: -claim.billedCents,
          paidCents: -claim.paidCents,
          patientCents: -claim.patientCents,
          adjustments: claim.adjustments.map(([group, reason, cents]) => [group, reason, -cents]),
        },
        addDeductible(claim, reduction),
      );
      record('reversal', 'The later ERA reverses the original CLP and pays a corrected amount.', {
        outcome: 'match',
        claimId: claim.claimId,
        originalTrace: era.trace,
        reversalTrace: target.trace,
      });
      count--;
    }
  }
  if (count) throw new Error(`Unable to place ${count} more reversals`);
}

function injectClaimErrors(eras, chargeCount, config, rng, newToken, record) {
  const rates = config.errorRates;
  const partialCount = Math.round(chargeCount * rates.partial_payment.rate);
  const denialCount = Math.round(chargeCount * rates.denial.rate);
  const remitCount = eras.reduce((total, era) => total + era.claims.length, 0);
  const unknownCount = Math.max(
    rates.unknown_claim.minimum,
    Math.round(remitCount * rates.unknown_claim.rate),
  );
  const recoverableCount = Math.ceil(unknownCount / 2);
  const candidates = rng.shuffled(
    eras
      .filter((era) => !era.scenario)
      .flatMap((era) => era.claims.map((claim, index) => ({ era, claim, index }))),
  );
  const selected = take(candidates, partialCount + denialCount + unknownCount, 'claim errors');

  for (const { era, claim, index } of selected.splice(0, partialCount)) {
    const cents = Math.floor((claim.paidCents * rng.int(30, 65)) / 100);
    era.claims[index] = addDeductible(claim, cents);
    record('partial_payment', 'PR-1 deductible shifts part of the allowed amount to the patient.', {
      outcome: 'match',
      trace: era.trace,
      claimId: claim.claimId,
    });
  }

  for (const { era, claim, index } of selected.splice(0, denialCount)) {
    era.claims[index] = {
      ...claim,
      status: '4',
      paidCents: 0,
      patientCents: 0,
      adjustments: [['CO', '50', claim.billedCents]],
    };
    record('denial', 'Status 4 with CO-50 denies the full billed amount.', {
      outcome: 'match',
      trace: era.trace,
      claimId: claim.claimId,
    });
  }

  for (const { era, claim, index } of selected.splice(0, recoverableCount)) {
    const claimId = `${claim.claimId.slice(0, -1)}${'ABCDEFGHIJ'[claim.claimId.at(-1)]}`;
    era.claims[index] = { ...claim, claimId };
    record(
      'unknown_claim_recoverable',
      'The last character of CLP01 is wrong. Token, DOS and CPT identify the charge.',
      {
        outcome: 'match',
        trace: era.trace,
        remitClaimId: claimId,
        claimId: claim.claimId,
      },
    );
  }

  for (const { era, claim } of selected) {
    const claimId = `MR9${claim.claimId.slice(3)}`;
    era.claims.push({ ...claim, external: true, claimId, patientToken: newToken(), dos: -1 });
    record(
      'unknown_claim',
      'An extra remit claim has no corresponding charge, patient token or service date.',
      {
        outcome: 'exception',
        exceptionType: 'UNKNOWN_CLAIM',
        trace: era.trace,
        claimId,
      },
    );
  }
}

export function injectScenarios(eras, chargeCount, config, clock, rng, newToken) {
  const rates = config.errorRates;
  const errors = [];
  const deposits = [];
  function record(type, note, expected) {
    const id = `E${String(errors.length + 1).padStart(4, '0')}`;
    errors.push({ id, type, expected, note });
  }

  function deposit(payer, day, cents, trace, matches = []) {
    const bankRef = `BR${String(deposits.length + 1).padStart(9, '0')}`;
    const suffix = trace ? `TRN*1*${trace}*${payer.taxId}\\` : 'BATCH';
    const description = `ACH CREDIT ${payer.name} HCCLAIMPMT ${suffix}`;
    deposits.push({ bankRef, description, day, cents, matches });
    return bankRef;
  }

  const batches = planTraceless(eras, rates, clock, rng, record);
  const available = rng.shuffled(eras.filter((era) => !era.scenario));
  for (const type of [
    'duplicate_era_file',
    'duplicate_bank_line',
    'split_deposit',
    'amount_mismatch',
    'late_era',
  ]) {
    const candidates =
      type === 'late_era' ? available.filter(({ day }) => clock.shift(day, -1) >= 0) : available;
    for (const era of take(candidates, rates[type].count, type)) {
      era.scenario = type;
      available.splice(available.indexOf(era), 1);
    }
  }

  injectRecoupments(eras, rates.recoupment.count, rng, record);
  injectReversals(eras, Math.round(chargeCount * rates.reversal.rate), clock, rng, record);
  injectClaimErrors(eras, chargeCount, config, rng, newToken, record);

  for (const batch of batches) {
    const { eras: group, day, cents, solutions } = batch;
    const payer = group[0].payer;
    const traces = group.map(({ trace }) => trace);
    if (solutions === 1) {
      const bankRef = deposit(payer, day, cents, null, group);
      record('lump_deposit', 'One untraced ACH credit pays the unique matching set of ERAs.', {
        outcome: 'match',
        bankRef,
        traces,
      });
    } else {
      const bankRef = deposit(payer, day, cents, null);
      record('ambiguous_deposit', 'Two ERAs have the same total within the bank posting window.', {
        outcome: 'exception',
        exceptionType: 'AMBIGUOUS_MATCH',
        bankRef,
        candidates: traces,
        trueTrace: rng.pick(traces),
        allowUnmatchedRemit: traces,
      });
    }
  }

  for (const era of eras) {
    const { trace, payer, totalCents, postedDay, scenario } = era;
    switch (scenario) {
      case 'late_deposit_outside_window':
      case 'missing_deposit':
      case 'lump_deposit':
      case 'ambiguous_deposit':
        break;

      case 'duplicate_era_file': {
        const duplicateOf = era.fileName;
        era.resendName = duplicateOf.replace('.835', '_resend.835');
        record(scenario, 'The resent ERA has identical content and a different filename.', {
          outcome: 'idempotent',
          fileName: era.resendName,
          duplicateOf,
        });
        deposit(payer, postedDay, totalCents, trace, [era]);
        break;
      }

      case 'duplicate_bank_line': {
        const originalBankRef = deposit(payer, postedDay, totalCents, trace, [era]);
        const extraDays = [0, 1, 2].filter((days) => clock.shift(postedDay, days) <= clock.lastDay);
        const bankRef = deposit(payer, clock.shift(postedDay, rng.pick(extraDays)), totalCents, trace);
        record(scenario, 'A second ACH credit repeats the trace and amount with a later bank reference.', {
          outcome: 'exception',
          exceptionType: 'DUPLICATE_PAYMENT',
          bankRef,
          originalBankRef,
        });
        break;
      }

      case 'split_deposit': {
        const firstCents = Math.floor((totalCents * rng.int(40, 60)) / 100);
        const secondDay = clock.shift(postedDay, rng.int(0, 1));
        const bankRefs = [
          deposit(payer, postedDay, firstCents, trace, [era]),
          deposit(payer, secondDay <= clock.lastDay ? secondDay : postedDay, totalCents - firstCents, trace, [
            era,
          ]),
        ];
        record(scenario, 'Two ACH credits carry one trace and together pay the ERA in full.', {
          outcome: 'match',
          bankRefs,
          trace,
        });
        break;
      }

      case 'amount_mismatch': {
        const fee = rng.int(100, Math.min(3500, totalCents - 1));
        const bankRef = deposit(payer, postedDay, totalCents - fee, trace);
        record(scenario, 'A bank fee reduces the ACH credit below the ERA total.', {
          outcome: 'exception',
          exceptionType: 'AMOUNT_MISMATCH',
          bankRef,
          trace,
        });
        break;
      }

      case 'late_era': {
        const day = clock.shift(era.day, -rng.int(1, 3));
        const bankRef = deposit(payer, day, totalCents, trace, [era]);
        record(scenario, 'The ACH credit posts before its ERA date.', { outcome: 'match', bankRef, trace });
        break;
      }

      default:
        deposit(payer, postedDay, totalCents, trace, [era]);
    }
  }

  for (let index = 0; index < rates.orphan_deposit.count; index++) {
    const payer = rng.pick(config.payers);
    const trace = `EFT${payer.id.slice(-1)}${String(eras.length + index + 1).padStart(7, '0')}`;
    const bankRef = deposit(payer, rng.pick(clock.serviceDays), rng.int(10000, 150000), trace);
    record('orphan_deposit', 'The ACH credit contains a trace for which no ERA arrived.', {
      outcome: 'exception',
      exceptionType: 'UNMATCHED_DEPOSIT',
      bankRef,
    });
  }

  return { deposits, errors };
}
