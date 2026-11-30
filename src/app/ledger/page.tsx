import { label, money } from '@/components/format';
import { AccountLink, Journal } from '@/components/journal';
import { Pagination } from '@/components/pagination';
import { Table } from '@/components/table';
import { journalPage, trialBalance } from '@/lib/queries/ledger';
import { PAGE_LIMIT, pageOffset, paginate } from '@/lib/queries/pagination';
import { pageDb } from '../data';
import { pageNumber, pageParams, parseOr404, type SearchParams } from '../params';

export const dynamic = 'force-dynamic';

const search = pageParams.extend({ accounts: pageNumber });

export default async function LedgerPage({ searchParams }: { searchParams: SearchParams }) {
  const pages = parseOr404(search, await searchParams);
  const db = await pageDb();
  const [balance, journal] = await Promise.all([trialBalance(db), journalPage(db, pages.page)]);
  const offset = pageOffset(pages.accounts);
  const accounts = paginate(balance.rows.slice(offset, offset + PAGE_LIMIT));
  const balanced = balance.differenceCents === 0;

  return (
    <>
      <h1>Ledger</h1>
      <p className={balanced ? 'status' : 'error'} role={balanced ? 'status' : 'alert'}>
        Difference: {money(balance.differenceCents)} — {balanced ? 'balanced' : 'out of balance'}
      </p>
      <Table
        caption="Trial balance"
        rows={accounts.rows}
        rowKey={(row) => row.code}
        columns={[
          { label: 'Code', render: (row) => <AccountLink code={row.code} /> },
          { label: 'Account', render: (row) => row.name },
          { label: 'Type', render: (row) => label(row.type) },
          { label: 'Debit', numeric: true, render: (row) => money(row.debitCents) },
          { label: 'Credit', numeric: true, render: (row) => money(row.creditCents) },
          { label: 'Balance', numeric: true, render: (row) => money(row.balanceCents) },
        ]}
        footer={
          <tr>
            <th scope="row" colSpan={3}>
              Total across all accounts
            </th>
            <td className="numeric">{money(balance.totalDebitCents)}</td>
            <td className="numeric">{money(balance.totalCreditCents)}</td>
            <td className="numeric">{money(balance.differenceCents)}</td>
          </tr>
        }
      />
      <Pagination
        path="/ledger"
        label="Accounts"
        page={pages.accounts}
        param="accounts"
        params={pages}
        hasNext={accounts.hasNext}
      />
      <Journal caption="Recent journal entries" rows={journal.rows} />
      <Pagination
        path="/ledger"
        label="Journal entries"
        page={pages.page}
        params={pages}
        hasNext={journal.hasNext}
      />
    </>
  );
}
