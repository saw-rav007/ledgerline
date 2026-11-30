import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { claimStatus, label, money, payer, score } from '@/components/format';
import { Pagination } from '@/components/pagination';
import { Table } from '@/components/table';
import { remittanceDetail } from '@/lib/queries/remittances';
import { pageDb } from '../../data';
import { pageNumber, parseOr404, type SearchParams } from '../../params';

export const dynamic = 'force-dynamic';

const search = z.object({
  claims: pageNumber,
  adjustments: pageNumber,
  plb: pageNumber,
  deposits: pageNumber,
});

export default async function RemittancePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const { id } = parseOr404(z.object({ id: z.uuid() }), await params);
  const pages = parseOr404(search, await searchParams);
  const detail = await remittanceDetail(await pageDb(), id, pages);
  if (!detail) notFound();
  const { remit, claims, adjustments, plb, deposits } = detail;
  const path = '/remittances/' + id;

  return (
    <>
      <Link href="/remittances" prefetch={false}>
        All remittances
      </Link>
      <h1>ERA {remit.traceNo}</h1>
      <dl className="facts">
        <div>
          <dt>Paid</dt>
          <dd>{remit.paidOn}</dd>
        </div>
        <div>
          <dt>Payer</dt>
          <dd>{payer(remit.payerId)}</dd>
        </div>
        <div>
          <dt>Total</dt>
          <dd className="metric">{money(remit.paidTotalCents)}</dd>
        </div>
      </dl>
      <Table
        caption="ERA claims"
        rows={claims.rows}
        rowKey={(row) => row.claim.id + (row.chargeId ?? '')}
        columns={[
          { label: 'Claim ID', render: ({ claim }) => claim.claimId },
          { label: 'Status', render: ({ claim }) => claimStatus(claim.statusCode) },
          { label: 'Billed', numeric: true, render: ({ claim }) => money(claim.billedCents) },
          { label: 'Paid', numeric: true, render: ({ claim }) => money(claim.paidCents) },
          {
            label: 'Patient responsibility',
            numeric: true,
            render: ({ claim }) => money(claim.patientRespCents),
          },
          {
            label: 'Matched charge',
            render: ({ chargeId, method, score: points }) =>
              chargeId ? (
                <>
                  <Link href={'/claims/' + chargeId} prefetch={false}>
                    {chargeId}
                  </Link>
                  {method !== null && points !== null && (
                    <>
                      {' '}
                      · {label(method)} · {score(points)}
                    </>
                  )}
                </>
              ) : (
                'Unlinked'
              ),
          },
        ]}
      />
      <Pagination
        path={path}
        label="ERA claims"
        page={pages.claims}
        param="claims"
        params={pages}
        hasNext={claims.hasNext}
      />
      <Table
        caption="Claim adjustments"
        rows={adjustments.rows}
        rowKey={(row) => row.adjustment.id}
        columns={[
          { label: 'Claim ID', render: (row) => row.claimId },
          { label: 'Claim segment', numeric: true, render: (row) => row.clpIndex },
          { label: 'Group', render: ({ adjustment }) => adjustment.groupCode },
          { label: 'Reason', render: ({ adjustment }) => adjustment.reasonCode },
          { label: 'Amount', numeric: true, render: ({ adjustment }) => money(adjustment.amountCents) },
        ]}
      />
      <Pagination
        path={path}
        label="Claim adjustments"
        page={pages.adjustments}
        param="adjustments"
        params={pages}
        hasNext={adjustments.hasNext}
      />
      <Table
        caption="Provider-level adjustments (PLB)"
        rows={plb.rows}
        rowKey={(row) => row.id}
        columns={[
          { label: 'Reason', render: (row) => row.reason },
          { label: 'Claim reference', render: (row) => row.refClaimId ?? '—' },
          { label: 'Amount', numeric: true, render: (row) => money(row.amountCents) },
        ]}
      />
      <Pagination
        path={path}
        label="Provider-level adjustments"
        page={pages.plb}
        param="plb"
        params={pages}
        hasNext={plb.hasNext}
      />
      <Table
        caption="Matched deposits"
        rows={deposits.rows}
        rowKey={(row) => row.match.id}
        columns={[
          {
            label: 'Bank reference',
            render: ({ deposit }) => (
              <Link href={'/deposits/' + deposit.id} prefetch={false}>
                {deposit.bankRef}
              </Link>
            ),
          },
          { label: 'Posted', render: ({ deposit }) => deposit.postedOn },
          { label: 'Amount', numeric: true, render: ({ deposit }) => money(deposit.amountCents) },
          { label: 'Method', render: ({ match }) => label(match.method) },
          { label: 'Score', numeric: true, render: ({ match }) => score(match.score) },
        ]}
      />
      <Pagination
        path={path}
        label="Matched deposits"
        page={pages.deposits}
        param="deposits"
        params={pages}
        hasNext={deposits.hasNext}
      />
    </>
  );
}
