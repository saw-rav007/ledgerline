// Search the same payer and business-day window used by the reconciler. Every total
// is positive, so branches that reach or exceed the target cannot yield longer matches.
function countSubsets(eras, cents, limit) {
  const amounts = eras.map((era) => era.totalCents);
  let matches = 0;

  function visit(start, remaining, slots) {
    for (let index = start; index < amounts.length && matches < limit; index++) {
      const rest = remaining - amounts[index];
      if (rest === 0) matches++;
      if (rest > 0 && slots > 1) visit(index + 1, rest, slots - 1);
    }
  }

  visit(0, cents, 6);
  return matches;
}

function countsAsPlanned(batches, traceFree, clock) {
  return batches.every(({ eras, day, cents, solutions }) => {
    const start = clock.shift(day, -3);
    const end = clock.shift(day, 3);
    const candidates = traceFree.filter(
      (era) => era.payer === eras[0].payer && era.day >= start && era.day <= end,
    );
    return countSubsets(candidates, cents, solutions + 1) === solutions;
  });
}

function transfers(from, to) {
  const movable = from.claims.filter(({ dos }) => to.day - dos >= 7 && to.day - dos <= 21);
  const groups = new Map([[0, []]]);
  for (const [index, first] of movable.entries()) {
    groups.set(first.paidCents, [first]);
    for (const second of movable.slice(index + 1)) {
      groups.set(first.paidCents + second.paidCents, [first, second]);
    }
  }
  return groups;
}

function balancePair(first, second) {
  const difference = first.totalCents - second.totalCents;
  if (difference === 0) return [first.claims, second.claims];
  if (difference % 2 !== 0) return;

  // Moving paid cents between dates changes the difference by twice that amount.
  const fromSecond = transfers(second, first);
  for (const [cents, outgoing] of transfers(first, second)) {
    const incoming = fromSecond.get(cents - difference / 2);
    if (!incoming) continue;
    const firstClaims = first.claims.filter((claim) => !outgoing.includes(claim)).concat(incoming);
    const secondClaims = second.claims.filter((claim) => !incoming.includes(claim)).concat(outgoing);
    if (firstClaims.length && secondClaims.length) return [firstClaims, secondClaims];
  }
}

function consecutiveRuns(eras, clock) {
  const byDay = new Map(eras.map((era) => [`${era.payer.id}/${era.day}`, era]));
  return eras.flatMap((first) => {
    const runs = [];
    const run = [first];
    for (let day = clock.shift(first.day, 1); run.length < 4; day = clock.shift(day, 1)) {
      const next = byDay.get(`${first.payer.id}/${day}`);
      if (!next) break;
      run.push(next);
      runs.push([...run]);
    }
    return runs;
  });
}

export function planTraceless(eras, rates, clock, rng, record) {
  const batches = [];
  const traceFree = [];
  const available = () => eras.filter((era) => !era.scenario);
  function reserve(type, group) {
    for (const era of group) era.scenario = type;
    traceFree.push(...group);
  }

  const outside = eras.filter(({ postedDay }) => postedDay > clock.lastDay);
  reserve('late_deposit_outside_window', outside);
  for (const { trace } of outside) {
    record('late_deposit_outside_window', 'Scheduled ACH posting falls after the export window.', {
      outcome: 'exception',
      exceptionType: 'UNMATCHED_REMIT',
      trace,
    });
  }

  function addBatches(type, count, candidates, tryBatch) {
    if (!count) return;
    for (const group of rng.shuffled(candidates)) {
      if (group.some((era) => era.scenario)) continue;
      if (!tryBatch(group)) continue;
      reserve(type, group);
      if (--count === 0) return;
    }
    throw new Error(`Unable to place ${count} more ${type} scenarios with the configured seed and window`);
  }

  addBatches(
    'ambiguous_deposit',
    rates.ambiguous_deposit.count,
    consecutiveRuns(available(), clock).filter((group) => group.length === 2),
    (group) => {
      const [first, second] = group;
      const balanced = balancePair(first, second);
      if (!balanced) return false;
      const original = [first.claims, second.claims];
      [first.claims, second.claims] = balanced;
      const day = clock.shift(second.day, 1);
      const batch = { eras: group, day, cents: first.totalCents, solutions: 2 };
      if (!countsAsPlanned([...batches, batch], [...traceFree, ...group], clock)) {
        [first.claims, second.claims] = original;
        return false;
      }
      batches.push(batch);
      return true;
    },
  );

  addBatches(
    'missing_deposit',
    rates.missing_deposit.count,
    available().map((era) => [era]),
    (group) => {
      if (!countsAsPlanned(batches, [...traceFree, ...group], clock)) return false;
      record('missing_deposit', 'The payer sent a remit without an ACH deposit.', {
        outcome: 'exception',
        exceptionType: 'UNMATCHED_REMIT',
        trace: group[0].trace,
      });
      return true;
    },
  );

  addBatches('lump_deposit', rates.lump_deposit.count, consecutiveRuns(available(), clock), (group) => {
    const cents = group.reduce((total, era) => total + era.totalCents, 0);
    const latest = group.at(-1);
    const postDays = rng.shuffled([clock.shift(latest.day, 1), clock.shift(latest.day, 2)]);
    for (const day of postDays) {
      if (day > clock.lastDay || group[0].day < clock.shift(day, -3)) continue;
      const batch = { eras: group, day, cents, solutions: 1 };
      if (!countsAsPlanned([...batches, batch], [...traceFree, ...group], clock)) continue;
      batches.push(batch);
      return true;
    }
    return false;
  });
  return batches;
}
