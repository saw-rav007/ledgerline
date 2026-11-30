import Link from 'next/link';
import { z } from 'zod';
import { money, utc } from '@/components/format';
import { Pagination } from '@/components/pagination';
import { ResolveForms } from '@/components/resolve-forms';
import { Table } from '@/components/table';
import { exceptionStatuses, exceptionTypes } from '@/lib/db/schema';
import { listExceptions, type ExceptionRow } from '@/lib/queries/exceptions';
import { pageDb } from '../data';
import { pageParams, parseOr404, type SearchParams } from '../params';
import { exceptionOptions } from './options';

export const dynamic = 'force-dynamic';

const search = pageParams.extend({
  type: z.union([z.enum(exceptionTypes), z.literal('')]).optional(),
  status: z
    .union([z.enum(exceptionStatuses), z.literal('')])
    .optional()
    .default('open'),
});

function References({ row }: { row: ExceptionRow }) {
  const { bankRef, depositId, trace, claimId, refClaimId, reason } = row.refs;
  return (
    <ul className="compact-list">
      {bankRef && (
        <li>
          Bank{' '}
          {depositId ? (
            <Link href={'/deposits/' + depositId} prefetch={false}>
              {bankRef}
            </Link>
          ) : (
            bankRef
          )}
        </li>
      )}
      {trace && <li>Trace {trace}</li>}
      {(claimId || refClaimId) && <li>Claim {claimId ?? refClaimId}</li>}
      {reason && <li>{reason}</li>}
      {!bankRef && !trace && !claimId && !refClaimId && !reason && <li>—</li>}
    </ul>
  );
}

export default async function ExceptionsPage({ searchParams }: { searchParams: SearchParams }) {
  const { page, type, status } = parseOr404(search, await searchParams);
  const { rows, hasNext } = await listExceptions(await pageDb(), page, {
    type: type || undefined,
    status: status || undefined,
  });

  return (
    <>
      <h1>Exceptions</h1>
      <form method="get" action="/exceptions" className="controls">
        <label>
          Type{' '}
          <select name="type" defaultValue={type ?? ''}>
            <option value="">All types</option>
            {exceptionTypes.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label>
          Status{' '}
          <select name="status" defaultValue={status}>
            <option value="">All statuses</option>
            {exceptionStatuses.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <button type="submit">Apply filters</button>
      </form>
      <Table
        caption="Exception queue"
        rows={rows}
        rowKey={(row) => row.id}
        columns={[
          { label: 'Type', render: (row) => row.type },
          { label: 'Status', render: (row) => row.status },
          { label: 'Impact', numeric: true, render: (row) => money(row.amountCents) },
          { label: 'Created', render: (row) => utc(row.createdAt) },
          { label: 'References', render: (row) => <References row={row} /> },
          {
            label: 'Suggestions and actions',
            render: (row) => {
              const { offers, options } = exceptionOptions(row);
              const suggestions = row.status === 'open' ? offers.filter((offer) => !offer.resolve) : offers;
              return (
                <>
                  {suggestions.length > 0 && (
                    <ul className="compact-list">
                      {suggestions.map(({ text, description }, index) => (
                        <li key={index}>
                          {text} · {description}
                        </li>
                      ))}
                    </ul>
                  )}
                  {row.status === 'open' && <ResolveForms id={row.id} options={options} />}
                  {row.status !== 'open' && suggestions.length === 0 && '—'}
                </>
              );
            },
          },
        ]}
      />
      <Pagination
        path="/exceptions"
        label="Exceptions"
        page={page}
        params={{ type, status }}
        hasNext={hasNext}
      />
    </>
  );
}
