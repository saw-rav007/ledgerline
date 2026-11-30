import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { label, money } from '@/components/format';
import { Pagination } from '@/components/pagination';
import { Table } from '@/components/table';
import { accountDetail } from '@/lib/queries/ledger';
import { pageDb } from '../../data';
import { accountCode, pageParams, parseOr404, type SearchParams } from '../../params';

export const dynamic = 'force-dynamic';

export default async function AccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: SearchParams;
}) {
  const { code } = parseOr404(z.object({ code: accountCode }), await params);
  const { page } = parseOr404(pageParams, await searchParams);
  const detail = await accountDetail(await pageDb(), code, page);
  if (!detail) notFound();
  const { account, balance, entries } = detail;
  const path = '/ledger/' + encodeURIComponent(code);

  return (
    <>
      <Link href="/ledger" prefetch={false}>
        Back to ledger
      </Link>
      <h1>
        {account.code} · {account.name}
      </h1>
      <dl className="facts">
        <div>
          <dt>Type</dt>
          <dd>{label(account.type)}</dd>
        </div>
        <div>
          <dt>Balance (debits less credits)</dt>
          <dd className="metric">{money(balance)}</dd>
        </div>
      </dl>
      <Table
        caption="Account journal entries"
        rows={entries.rows}
        rowKey={(row) => row.seq}
        columns={[
          { label: 'Sequence', numeric: true, render: (row) => row.seq },
          { label: 'Date', render: (row) => row.occurredOn },
          { label: 'Kind', render: (row) => label(row.kind) },
          { label: 'Source reference', render: (row) => row.sourceRef },
          { label: 'Memo', render: (row) => row.memo || '—' },
          { label: 'Debit', numeric: true, render: (row) => money(row.debit) },
          { label: 'Credit', numeric: true, render: (row) => money(row.credit) },
        ]}
      />
      <Pagination path={path} label="Account entries" page={page} hasNext={entries.hasNext} />
    </>
  );
}
