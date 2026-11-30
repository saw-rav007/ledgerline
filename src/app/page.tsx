import Link from 'next/link';
import { money } from '@/components/format';
import { readProof } from '@/lib/proof';
import { pageDb } from './data';
import { navigation } from './navigation';

export const dynamic = 'force-dynamic';

const domainMetrics = [
  ['autoMatchPrecision', 'Auto-match precision'],
  ['exceptionRecall', 'Exception recall'],
  ['reconcileSeconds', 'Reconciliation time'],
  ['tamperCasesDetected', 'Audit tamper cases detected'],
  ['trialBalanceCents', 'Trial balance difference'],
] as const;

export default async function HomePage() {
  await pageDb();
  const proof = await readProof();
  const lighthouse = proof?.lighthouse;
  const mobile = lighthouse?.mobile;
  const mobileMethod =
    mobile?.method ??
    lighthouse?.method ??
    (lighthouse?.runs
      ? `Lowest page median across the audited screens, using ${lighthouse.runs} simulated mobile runs per page.`
      : 'Lighthouse simulated mobile.');

  return (
    <>
      <section className="overview" aria-labelledby="overview-title">
        <p className="eyebrow">All data synthetic</p>
        <h1 id="overview-title">Ledgerline</h1>
        <section className="panel" aria-labelledby="start-here-title">
          <h2 id="start-here-title">Start here: try it in 60 seconds</h2>
          <p>
            Bank deposits arrive in lumps that don’t match what you billed. Insurers send separate notices
            about what they paid or held back. When you try to line it all up in a spreadsheet, it’s easy to
            lose track of money you’re owed. All the data in this demo is made up.
          </p>
          <ol className="my-3 list-decimal space-y-2 pl-6">
            <li>
              <Link href="/imports" prefetch={false}>
                Import the sample bank file
              </Link>
              . Choose “Load sample files” to bring in made-up deposits, bills, and payment notices so
              Ledgerline can match them up.
            </li>
            <li>
              <Link href="/exceptions" prefetch={false}>
                See the matches and the flagged exceptions
              </Link>
              . Check where payments need a closer look.
            </li>
            <li>
              <Link href="/audit" prefetch={false}>
                Open the audit trail and check nothing was changed
              </Link>
              . Run the check on the page to see whether the log is intact.
            </li>
          </ol>
          <h3 className="font-semibold">What to notice</h3>
          <ul className="list-disc pl-6">
            <li>Every flagged item has a reason and a suggested fix.</li>
            <li>The books always balance.</li>
            <li>The audit page can verify that entries in the log haven’t been edited.</li>
          </ul>
        </section>
        <p className="intro">
          See how bank deposits, payer remittances and billed claims reconcile in a double-entry ledger.
        </p>
        <p>
          Ledgerline is a concept build by Shipwright Labs for Maple Row Physio, a fictional clinic group. All
          payers are fictional.
        </p>
        <dl className="cards overview-sources">
          <div>
            <dt>Bank</dt>
            <dd>Shows when cash arrived, often in a lump deposit.</dd>
          </div>
          <div>
            <dt>Payer remittance (ERA)</dt>
            <dd>Explains what the payer paid, adjusted, denied or took back on each claim.</dd>
          </div>
          <div>
            <dt>Practice system</dt>
            <dd>Records what the clinic billed and when services were provided.</dd>
          </div>
        </dl>
        <p>
          Ledgerline connects those records, flags exceptions for review and records changes in a verifiable
          audit trail.
        </p>
      </section>
      <section className="panel" aria-labelledby="proof-title">
        <h2 id="proof-title">Proof</h2>
        <p>
          Generated {proof?.generatedAt ?? 'not measured yet'} · Commit{' '}
          {proof?.commit ? <code>{proof.commit}</code> : 'not measured yet'}
        </p>
        <dl className="cards proof-metrics">
          {domainMetrics.map(([key, title]) => {
            const metric = proof?.domain?.[key];
            const value =
              key === 'trialBalanceCents' && proof?.domain?.trialBalanceCents
                ? money(proof.domain.trialBalanceCents.value)
                : metric
                  ? [String(metric.value), metric.unit].filter(Boolean).join(' ')
                  : 'not measured yet';
            return (
              <div key={key}>
                <dt>{title}</dt>
                <dd>{value}</dd>
                {metric && <dd>{metric.method}</dd>}
              </div>
            );
          })}
          {(['performance', 'accessibility'] as const).map((key) => {
            const metric = mobile?.[key];
            return (
              <div key={key}>
                <dt>Lighthouse mobile {key}</dt>
                <dd>
                  {typeof metric === 'number'
                    ? metric
                    : metric
                      ? [String(metric.value), metric.unit].filter(Boolean).join(' ')
                      : 'not measured yet'}
                </dd>
                {metric !== undefined && <dd>{typeof metric === 'number' ? mobileMethod : metric.method}</dd>}
              </div>
            );
          })}
        </dl>
      </section>
      <section aria-labelledby="screens-title">
        <h2 id="screens-title">Explore Ledgerline</h2>
        <ul className="screen-links">
          {navigation
            .filter(({ href }) => href !== '/')
            .map(({ href, label }) => (
              <li key={href}>
                <Link href={href} prefetch={false}>
                  {label}
                </Link>
              </li>
            ))}
        </ul>
      </section>
    </>
  );
}
