import Link from 'next/link';
import type { JournalRow } from '@/lib/queries/ledger';
import { label, money } from './format';
import { Table } from './table';

export function AccountLink({ code }: { code: string }) {
  return (
    <Link href={'/ledger/' + encodeURIComponent(code)} prefetch={false}>
      {code}
    </Link>
  );
}

export function Journal({ rows, caption = 'Journal entries' }: { rows: JournalRow[]; caption?: string }) {
  return (
    <Table
      caption={caption}
      rows={rows}
      rowKey={(row) => row.id}
      columns={[
        { label: 'Sequence', numeric: true, render: (row) => row.seq },
        { label: 'Date', render: (row) => row.occurredOn },
        { label: 'Kind', render: (row) => label(row.kind) },
        { label: 'Source reference', render: (row) => row.sourceRef },
        { label: 'Memo', render: (row) => row.memo || '—' },
        {
          label: 'Postings',
          render: (row) => (
            <ul className="postings">
              {row.lines.map((line) => (
                <li key={line.id}>
                  <AccountLink code={line.code} /> {line.debit ? 'Debit' : 'Credit'}{' '}
                  <span className="numeric">{money(line.debit || line.credit)}</span>
                </li>
              ))}
            </ul>
          ),
        },
      ]}
    />
  );
}
