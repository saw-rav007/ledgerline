import Link from 'next/link';
import { money, payer } from '@/components/format';
import { Pagination } from '@/components/pagination';
import { Table } from '@/components/table';
import { listRemittances } from '@/lib/queries/remittances';
import { pageDb } from '../data';
import { pageParams, parseOr404, type SearchParams } from '../params';

export const dynamic = 'force-dynamic';

export default async function RemittancesPage({ searchParams }: { searchParams: SearchParams }) {
  const { page } = parseOr404(pageParams, await searchParams);
  const { rows, hasNext } = await listRemittances(await pageDb(), page);

  return (
    <>
      <h1>Remittances</h1>
      <Table
        caption="Electronic remittance advice (ERA)"
        rows={rows}
        rowKey={(row) => row.id}
        columns={[
          { label: 'Paid', render: (row) => row.paidOn },
          {
            label: 'Trace',
            render: (row) => (
              <Link href={'/remittances/' + row.id} prefetch={false}>
                {row.traceNo}
              </Link>
            ),
          },
          { label: 'Payer', render: (row) => payer(row.payerId) },
          { label: 'Total', numeric: true, render: (row) => money(row.paidTotalCents) },
          { label: 'Claims', numeric: true, render: (row) => row.claimsCount },
          {
            label: 'Deposit status',
            render: (row) =>
              row.depositCount
                ? `Matched to ${row.depositCount} ${row.depositCount === 1 ? 'deposit' : 'deposits'}`
                : 'Unmatched',
          },
        ]}
      />
      <Pagination path="/remittances" label="Remittances" page={page} hasNext={hasNext} />
    </>
  );
}
