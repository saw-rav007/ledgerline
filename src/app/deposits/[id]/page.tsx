import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { describeComponents, label, money, payer, score } from '@/components/format';
import { Journal } from '@/components/journal';
import { Pagination } from '@/components/pagination';
import { Table } from '@/components/table';
import { depositDetail } from '@/lib/queries/deposits';
import { pageDb } from '../../data';
import { pageNumber, parseOr404, type SearchParams } from '../../params';

export const dynamic = 'force-dynamic';

const search = z.object({ remits: pageNumber, exceptions: pageNumber, journal: pageNumber });

export default async function DepositPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const { id } = parseOr404(z.object({ id: z.uuid() }), await params);
  const pages = parseOr404(search, await searchParams);
  const detail = await depositDetail(await pageDb(), id, pages);
  if (!detail) notFound();
  const { deposit, remits, exceptions, journal } = detail;
  const path = '/deposits/' + id;

  return (
    <>
      <Link href="/deposits" prefetch={false}>
        All deposits
      </Link>
      <h1>Deposit {deposit.bankRef}</h1>
      <dl className="facts">
        <div>
          <dt>Posted</dt>
          <dd>{deposit.postedOn}</dd>
        </div>
        <div>
          <dt>Payer</dt>
          <dd>{payer(deposit.payerId)}</dd>
        </div>
        <div>
          <dt>Trace</dt>
          <dd>{deposit.traceNo ?? '—'}</dd>
        </div>
        <div>
          <dt>Amount</dt>
          <dd className="metric">{money(deposit.amountCents)}</dd>
        </div>
        <div>
          <dt>Description</dt>
          <dd>{deposit.description}</dd>
        </div>
      </dl>
      <Table
        caption="Matched ERAs"
        rows={remits.rows}
        rowKey={(row) => row.match.id}
        columns={[
          {
            label: 'Trace',
            render: ({ remit }) => (
              <Link href={'/remittances/' + remit.id} prefetch={false}>
                {remit.traceNo}
              </Link>
            ),
          },
          { label: 'Paid', render: ({ remit }) => remit.paidOn },
          { label: 'ERA total', numeric: true, render: ({ remit }) => money(remit.paidTotalCents) },
          { label: 'Method', render: ({ match }) => label(match.method) },
          { label: 'Score', numeric: true, render: ({ match }) => score(match.score) },
          { label: 'Score components', render: ({ match }) => describeComponents(match.components) || '—' },
        ]}
      />
      <Pagination
        path={path}
        label="Matched ERAs"
        page={pages.remits}
        param="remits"
        params={pages}
        hasNext={remits.hasNext}
      />
      <Table
        caption="Open exceptions for this deposit"
        rows={exceptions.rows}
        rowKey={(row) => row.id}
        columns={[
          {
            label: 'Type',
            render: (row) => (
              <Link href={`/exceptions?status=open&type=${row.type}`} prefetch={false}>
                {row.type}
              </Link>
            ),
          },
          { label: 'Impact', numeric: true, render: (row) => money(row.amountCents) },
        ]}
      />
      <Pagination
        path={path}
        label="Deposit exceptions"
        page={pages.exceptions}
        param="exceptions"
        params={pages}
        hasNext={exceptions.hasNext}
      />
      <Journal rows={journal.rows} />
      <Pagination
        path={path}
        label="Deposit journal"
        page={pages.journal}
        param="journal"
        params={pages}
        hasNext={journal.hasNext}
      />
    </>
  );
}
