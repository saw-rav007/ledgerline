import { money, payer } from '@/components/format';
import { Table } from '@/components/table';
import { arAging, dashboardCash, dashboardExceptions } from '@/lib/queries/dashboard';
import { pageDb } from '../data';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const db = await pageDb();
  const [cash, exceptions, aging] = await Promise.all([
    dashboardCash(db),
    dashboardExceptions(db),
    arAging(db),
  ]);

  return (
    <>
      <h1>Dashboard</h1>
      <dl className="cards">
        <div>
          <dt>Cash received</dt>
          <dd className="metric">{money(cash.received)}</dd>
        </div>
        <div>
          <dt>Cash posted to Bank</dt>
          <dd className="metric">{money(cash.posted)}</dd>
        </div>
        <div>
          <dt>Unreconciled</dt>
          <dd className="metric">{money(cash.unreconciled)}</dd>
          <dd>
            Suspense {money(cash.suspense)} · Payer clearing {money(cash.clearing)}
          </dd>
        </div>
        <div>
          <dt>Open exceptions</dt>
          <dd className="metric">{exceptions.reduce((count, row) => count + row.count, 0)}</dd>
        </div>
      </dl>
      <Table
        caption="Open exceptions by type"
        rows={exceptions}
        rowKey={(row) => row.type}
        columns={[
          { label: 'Type', render: (row) => row.type },
          { label: 'Count', numeric: true, render: (row) => row.count },
          { label: 'Impact', numeric: true, render: (row) => money(row.amount) },
        ]}
      />
      <section aria-labelledby="aging-title">
        <h2 id="aging-title">Payer A/R aging</h2>
        <p>
          {aging.asOf
            ? `As of ${aging.asOf}, the latest bank or ERA date.`
            : 'An as-of date is available after a bank or ERA import.'}
        </p>
        <Table
          caption="Open payer A/R by days since service"
          rows={aging.payers}
          rowKey={(row) => row.payerId}
          columns={[
            { label: 'Payer', render: (row) => payer(row.payerId) },
            { label: '0–30', numeric: true, render: (row) => money(row.current) },
            { label: '31–60', numeric: true, render: (row) => money(row.days31) },
            { label: '61–90', numeric: true, render: (row) => money(row.days61) },
            { label: '90+', numeric: true, render: (row) => money(row.days90) },
            { label: 'Total', numeric: true, render: (row) => money(row.total) },
          ]}
        />
      </section>
    </>
  );
}
