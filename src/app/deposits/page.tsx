import Link from 'next/link';
import { label, money, payer, score } from '@/components/format';
import { Pagination } from '@/components/pagination';
import { Table } from '@/components/table';
import { listDeposits } from '@/lib/queries/deposits';
import { pageDb } from '../data';
import { pageParams, parseOr404, type SearchParams } from '../params';

export const dynamic = 'force-dynamic';

export default async function DepositsPage({ searchParams }: { searchParams: SearchParams }) {
  const { page } = parseOr404(pageParams, await searchParams);
  const { rows, hasNext } = await listDeposits(await pageDb(), page);

  return (
    <>
      <h1>Deposits</h1>
      <Table
        caption="Bank deposits"
        rows={rows}
        rowKey={(row) => row.id}
        columns={[
          { label: 'Posted', render: (row) => row.postedOn },
          {
            label: 'Bank reference',
            render: (row) => (
              <Link href={'/deposits/' + row.id} prefetch={false}>
                {row.bankRef}
              </Link>
            ),
          },
          { label: 'Payer', render: (row) => payer(row.payerId) },
          { label: 'Trace', render: (row) => row.traceNo ?? '—' },
          { label: 'Amount', numeric: true, render: (row) => money(row.amountCents) },
          {
            label: 'Status',
            render: (row) =>
              row.matchMethod !== null && row.matchScore !== null
                ? `Matched · ${label(row.matchMethod)} · ${score(row.matchScore)}`
                : (row.exceptionType ?? 'Unmatched'),
          },
        ]}
      />
      <Pagination path="/deposits" label="Deposits" page={page} hasNext={hasNext} />
    </>
  );
}
