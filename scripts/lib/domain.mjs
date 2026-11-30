const metric = (value, unit, method) => ({ value, unit, method });
const round = (value, places) => Number(value.toFixed(places));

function describeExpected({ outcome, exceptionType }) {
  if (outcome === 'idempotent') return 'Re-import returned already_imported with identical table counts.';
  if (outcome === 'match') return 'All expected links matched automatically without a related exception.';
  const exception = `The evaluator found ${exceptionType} with the expected references.`;
  return exceptionType === 'AMBIGUOUS_MATCH' ? `${exception} No candidate was picked.` : exception;
}

export function domainMetrics(accuracy, groundTruth, dashboard, pageScores) {
  const {
    report,
    counts,
    reconcileSeconds,
    importReconcileSeconds,
    tamper,
    trialBalanceCents,
    reimportChangedRows,
    auditOk,
  } = accuracy;
  const { autoMatch, exceptions, perType } = report;
  const {
    charges,
    remit_claims: remitClaims,
    bank_lines: bankLines,
    journal_entries: journalEntries,
  } = counts;
  const expectedByType = new Map();
  for (const { type, expected } of groundTruth.errors) {
    if (!expectedByType.has(type)) expectedByType.set(type, new Set());
    expectedByType.get(type).add(describeExpected(expected));
  }
  const errorTypes = Object.fromEntries(
    Object.entries(perType).map(([type, result]) => [
      `errorType_${type}`,
      metric(`${result.passed}/${result.instances}`, 'cases', [...expectedByType.get(type)].join(' ')),
    ]),
  );

  return {
    autoMatchPrecision: metric(
      Math.floor(autoMatch.precision * 10_000) / 10_000,
      'ratio',
      'Fraction of automatic links present in ground truth, rounded down to four decimal places.',
    ),
    autoMatchRecall: metric(
      round(autoMatch.recall, 4),
      'ratio',
      'Fraction of ground-truth links made automatically.',
    ),
    exceptionRecall: metric(
      round(exceptions.recall, 4),
      'ratio',
      'Fraction of ground-truth exceptions found with the expected type and references.',
    ),
    unexpectedExceptions: metric(
      exceptions.unexpected.length,
      'count',
      'Count of unexplained exceptions listed by the evaluator, which lists up to 50.',
    ),
    ...errorTypes,
    reconcileSeconds: metric(
      round(reconcileSeconds, 2),
      's',
      'fresh in-memory PGlite: full reconcile (match, post ~9k journal entries, exceptions, audit) of the imported 60-day dataset, median of 3 runs on this laptop',
    ),
    importReconcileSeconds: metric(
      round(importReconcileSeconds, 2),
      's',
      'fresh in-memory PGlite: import all 122 sample files + full reconcile, median of 3 runs on this laptop',
    ),
    tamperCasesDetected: metric(
      tamper.detected,
      'cases',
      `The audit verifier detected ${tamper.detected} of ${tamper.cases} seeded cases across ${Object.keys(tamper.byKind).length} kinds, including edits, deletions, insertions, reordering and suffix rewrites.`,
    ),
    tamperCasesTotal: metric(
      tamper.cases,
      'cases',
      'Total seeded audit tamper cases, using 20 cases per kind.',
    ),
    trialBalanceCents: metric(
      trialBalanceCents,
      'cents',
      'Total journal debits minus total journal credits after the final reconcile.',
    ),
    reimportChangedRows: metric(
      reimportChangedRows,
      'boolean',
      'Compared table counts before and after re-importing every sample file and reconciling again.',
    ),
    auditChainVerified: metric(
      auditOk,
      'boolean',
      'Verified the stored audit chain after import and reconciliation.',
    ),
    rows: metric(
      charges + remitClaims + bankLines,
      'rows',
      `Summed ${charges} charges, ${remitClaims} remittance claims and ${bankLines} bank lines.`,
    ),
    journalEntries: metric(
      journalEntries,
      'entries',
      'Counted journal entries on the final accuracy database.',
    ),
    dashboardP95Ms: metric(
      round(dashboard.p95, 2),
      'ms',
      '30 sequential localhost requests to /dashboard on next start',
    ),
    lighthousePages: metric(
      pageScores,
      'scores',
      'Median performance and accessibility scores from five simulated mobile Lighthouse runs per page.',
    ),
  };
}
