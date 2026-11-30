import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { claimStatus, label, money, payer, score } from '@/components/format';
import { Journal } from '@/components/journal';
import { Pagination } from '@/components/pagination';
import { Table } from '@/components/table';
import { claimDetail } from '@/lib/queries/claims';
import { pageDb } from '../../data';
import { claimIdParam, pageNumber, parseOr404, type SearchParams } from '../../params';

export const dynamic = 'force-dynamic';

const search = z.object({ remits: pageNumber, journal: pageNumber });

export default async function ClaimPage({
  params,
  searchParams,
}: {
  params: Promise<{ claimId: string }>;
  searchParams: SearchParams;
}) {
  const { claimId } = parseOr404(z.object({ claimId: claimIdParam }), await params);
  const pages = parseOr404(search, await searchParams);
  const detail = await claimDetail(await pageDb(), claimId, pages);
  if (!detail) notFound();
  const { charge, remits, journal } = detail;
  const path = '/claims/' + claimId;

  return (
    <>
      <Link href="/claims" prefetch={false}>
        All claims
      </Link>
      <h1>Claim {claimId}</h1>
      <dl className="facts">
        <div>
          <dt>Patient token</dt>
          <dd>{charge.patientToken}</dd>
        </div>
        <div>
          <dt>Service date</dt>
          <dd>{charge.dos}</dd>
        </div>
        <div>
          <dt>CPT</dt>
          <dd>{charge.cpt}</dd>
        </div>
        <div>
          <dt>Payer</dt>
          <dd>{payer(charge.payerId)}</dd>
        </div>
        <div>
          <dt>Billed</dt>
          <dd className="metric">{money(charge.billedCents)}</dd>
        </div>
        <div>
          <dt>Open payer A/R</dt>
          <dd className="metric">{money(charge.openAr)}</dd>
        </div>
      </dl>
      <Table
        caption="Linked ERA claims"
        rows={remits.rows}
        rowKey={(row) => row.match.id}
        columns={[
          {
            label: 'ERA trace',
            render: ({ remit }) => (
              <Link href={'/remittances/' + remit.id} prefetch={false}>
                {remit.traceNo}
              </Link>
            ),
          },
          { label: 'Paid on', render: ({ remit }) => remit.paidOn },
          { label: 'Claim ID as sent', render: ({ claim }) => claim.claimId },
          { label: 'Status', render: ({ claim }) => claimStatus(claim.statusCode) },
          { label: 'Billed', numeric: true, render: ({ claim }) => money(claim.billedCents) },
          { label: 'Paid', numeric: true, render: ({ claim }) => money(claim.paidCents) },
          {
            label: 'Patient responsibility',
            numeric: true,
            render: ({ claim }) => money(claim.patientRespCents),
          },
          { label: 'Match', render: ({ match }) => label(match.method) + ' · ' + score(match.score) },
        ]}
      />
      <Pagination
        path={path}
        label="Linked ERA claims"
        page={pages.remits}
        param="remits"
        params={pages}
        hasNext={remits.hasNext}
      />
      <Journal rows={journal.rows} />
      <Pagination
        path={path}
        label="Claim journal"
        page={pages.journal}
        param="journal"
        params={pages}
        hasNext={journal.hasNext}
      />
    </>
  );
}
