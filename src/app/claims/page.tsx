import Link from 'next/link';
import { z } from 'zod';
import { money, payer } from '@/components/format';
import { Pagination } from '@/components/pagination';
import { Table } from '@/components/table';
import { listClaims } from '@/lib/queries/claims';
import { pageDb } from '../data';
import { pageParams, parseOr404, type SearchParams } from '../params';

export const dynamic = 'force-dynamic';

const search = pageParams.extend({
  q: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{0,20}$/)
    .optional(),
});

export default async function ClaimsPage({ searchParams }: { searchParams: SearchParams }) {
  const { page, q } = parseOr404(search, await searchParams);
  const { rows, hasNext } = await listClaims(await pageDb(), page, q);

  return (
    <>
      <h1>Claims</h1>
      <form method="get" action="/claims" className="controls">
        <label>
          Claim ID <input type="search" name="q" defaultValue={q} maxLength={20} pattern="[A-Za-z0-9]*" />
        </label>
        <button type="submit">Search</button>
        {q && (
          <Link href="/claims" prefetch={false}>
            Clear search
          </Link>
        )}
      </form>
      <Table
        caption="Practice charges"
        rows={rows}
        rowKey={(row) => row.id}
        columns={[
          {
            label: 'Claim ID',
            render: (row) => (
              <Link href={'/claims/' + row.claimId} prefetch={false}>
                {row.claimId}
              </Link>
            ),
          },
          { label: 'Patient token', render: (row) => row.patientToken },
          { label: 'Service date', render: (row) => row.dos },
          { label: 'CPT', render: (row) => row.cpt },
          { label: 'Payer', render: (row) => payer(row.payerId) },
          { label: 'Billed', numeric: true, render: (row) => money(row.billedCents) },
          { label: 'Open payer A/R', numeric: true, render: (row) => money(row.openAr) },
        ]}
      />
      <Pagination path="/claims" label="Claims" page={page} params={{ q }} hasNext={hasNext} />
    </>
  );
}
