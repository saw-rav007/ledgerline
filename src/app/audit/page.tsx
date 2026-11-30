import { AuditForms } from '@/components/audit-forms';
import { money, utc } from '@/components/format';
import { Pagination } from '@/components/pagination';
import { Table } from '@/components/table';
import { toHex } from '@/lib/audit/chain';
import { auditEvent, auditHead, listAudit } from '@/lib/queries/audit';
import { pageDb } from '../data';
import { pageParams, parseOr404, sequenceNumber, type SearchParams } from '../params';
import { auditPayload } from './audit-form-data';

export const dynamic = 'force-dynamic';

const search = pageParams.extend({ seq: sequenceNumber.optional() });

function summarize(payload: unknown) {
  const result = auditPayload.safeParse(payload);
  if (!result.success) return '—';
  return (
    Object.entries(result.data)
      .map(([key, value]) => {
        const isMoney = typeof value === 'number' && key.endsWith('Cents');
        const title = (isMoney ? key.slice(0, -5) : key).replace(/([A-Z])/g, ' $1').toLowerCase();
        const display = isMoney
          ? money(value)
          : key === 'fileSha256' && typeof value === 'string'
            ? value.slice(0, 12)
            : value !== null && typeof value === 'object'
              ? JSON.stringify(value)
              : String(value);
        return `${title} ${display}`;
      })
      .join(' · ') || '—'
  );
}

export default async function AuditPage({ searchParams }: { searchParams: SearchParams }) {
  const { page, seq } = parseOr404(search, await searchParams);
  const db = await pageDb();
  const [events, head] = await Promise.all([listAudit(db, page), auditHead(db)]);
  const demo = process.env.DEMO_MODE !== '0';
  const selected = seq ?? (head ? Math.ceil(head.seq / 2) : undefined);
  const event = demo && selected !== undefined ? await auditEvent(db, selected) : undefined;
  const payload = auditPayload.safeParse(event?.payload);
  const target =
    event && payload.success && payload.data.tampered !== true
      ? { seq: event.seq, original: JSON.stringify(payload.data) }
      : undefined;
  const permalink =
    '/audit?' + new URLSearchParams({ page: String(page), ...(selected ? { seq: String(selected) } : {}) });

  return (
    <>
      <h1>Audit</h1>
      <section className="panel" aria-labelledby="verify-title">
        <h2 id="verify-title">Chain verification</h2>
        <p>The verifier recomputes every event hash and checks that it links to the preceding event.</p>
        {head && (
          <p>
            Recorded head #{head.seq} · <code title={head.hash}>{head.hash.slice(0, 12)}</code>
          </p>
        )}
        {demo && (
          <>
            <p>
              The demonstration uses a DEMO-only privileged SQL function to change one event payload while
              keeping its recorded hash. Restore the event before leaving this page to reapply the original
              payload.
            </p>
            {head && (
              <form method="get" action="/audit" className="controls">
                <input type="hidden" name="page" value={page} />
                <label>
                  Event sequence{' '}
                  <input
                    type="number"
                    name="seq"
                    required
                    min={1}
                    max={head.seq}
                    step={1}
                    defaultValue={selected}
                  />
                </label>
                <button type="submit" className="secondary">
                  Select event
                </button>
              </form>
            )}
            {selected !== undefined && !event && (
              <p role="alert" className="error">
                Event #{selected} was not found.
              </p>
            )}
          </>
        )}
        <AuditForms event={target} permalink={permalink} />
      </section>
      <Table
        caption="Audit events, newest first"
        rows={events.rows}
        rowKey={(row) => row.seq}
        columns={[
          { label: 'Sequence', numeric: true, render: (row) => row.seq },
          { label: 'Time', render: (row) => utc(row.at) },
          { label: 'Actor', render: (row) => row.actor },
          { label: 'Action', render: (row) => row.action },
          { label: 'Payload summary', render: (row) => summarize(row.payload) },
          {
            label: 'Hash',
            render: (row) => {
              const hash = toHex(row.hash);
              return <code title={hash}>{hash.slice(0, 12)}</code>;
            },
          },
        ]}
      />
      <Pagination path="/audit" label="Audit events" page={page} params={{ seq }} hasNext={events.hasNext} />
    </>
  );
}
