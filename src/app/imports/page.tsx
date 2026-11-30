import { z } from 'zod';
import { utc } from '@/components/format';
import { Pagination } from '@/components/pagination';
import { SampleImportForm } from '@/components/sample-import-form';
import { Table } from '@/components/table';
import { importByHash, importHistory, latestQuarantine } from '@/lib/queries/imports';
import { pageDb } from '../data';
import { pageParams, parseOr404, type SearchParams } from '../params';

export const dynamic = 'force-dynamic';

const search = pageParams.extend({
  result: z.enum(['imported', 'already_imported', 'already_imported_reconciled']).optional(),
  hash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  error: z.enum(['invalid', 'format', 'failed']).optional(),
});

const messages = {
  invalid: 'Choose a non-empty .csv or .835 file up to 5 MB.',
  format: 'The upload could not be read as a bank CSV, charges CSV or 835-lite file.',
  failed: 'Import or reconciliation failed. You can retry the same file safely.',
};

export default async function ImportsPage({ searchParams }: { searchParams: SearchParams }) {
  const { page, result, hash, error } = parseOr404(search, await searchParams);
  const db = await pageDb();
  const [history, quarantine, file] = await Promise.all([
    importHistory(db, page),
    latestQuarantine(db),
    result && hash ? importByHash(db, hash) : undefined,
  ]);

  return (
    <>
      <h1>Imports</h1>
      <div className="import-controls">
        <section className="panel" aria-labelledby="sample-title">
          <h2 id="sample-title">Sample files</h2>
          <SampleImportForm />
        </section>
        <section className="panel" aria-labelledby="upload-title">
          <h2 id="upload-title">Upload a file</h2>
          <form action="/imports/upload" method="post" encType="multipart/form-data" className="controls">
            <label>
              Synthetic source file{' '}
              <input type="file" name="file" accept=".csv,.835" required aria-describedby="upload-limit" />
            </label>
            <button type="submit">Import and reconcile</button>
          </form>
          <p id="upload-limit">Bank CSV, charges CSV or 835-lite. Maximum 5 MB.</p>
          {error && (
            <p role="alert" className="error">
              {messages[error]}
            </p>
          )}
          {file && (result === 'already_imported' || result === 'already_imported_reconciled') && (
            <p role="status" className="status">
              Already imported —{' '}
              {result === 'already_imported' ? 'nothing changed' : 'reconciliation completed pending work'}{' '}
              (file hash <code>{file.fileSha256}</code>)
            </p>
          )}
          {file && result === 'imported' && (
            <p role="status" className="status">
              Imported {file.filename} and reconciled. {file.rowsOk} ok ·{' '}
              {file.rowsTotal - file.rowsOk - file.rowsQuarantined} duplicate · {file.rowsQuarantined}{' '}
              quarantined.
            </p>
          )}
        </section>
      </div>
      <Table
        caption="Import history"
        rows={history.rows}
        rowKey={(row) => row.id}
        columns={[
          { label: 'Filename', render: (row) => row.filename },
          { label: 'Source', render: (row) => row.source },
          { label: 'Imported at', render: (row) => utc(row.importedAt) },
          {
            label: 'SHA-256',
            render: (row) => <code title={row.fileSha256}>{row.fileSha256.slice(0, 12)}</code>,
          },
          { label: 'Total', numeric: true, render: (row) => row.rowsTotal },
          { label: 'OK', numeric: true, render: (row) => row.rowsOk },
          { label: 'Duplicate', numeric: true, render: (row) => row.rowsDuplicate },
          { label: 'Quarantined', numeric: true, render: (row) => row.rowsQuarantined },
        ]}
      />
      <Pagination path="/imports" label="Import history" page={page} hasNext={history.hasNext} />
      <Table
        caption="Latest quarantined rows (up to 50)"
        rows={quarantine}
        rowKey={(row) => row.id}
        columns={[
          { label: 'Filename', render: (row) => row.filename },
          { label: 'Source line', numeric: true, render: (row) => row.line },
          { label: 'Reason', render: (row) => row.reason },
        ]}
      />
    </>
  );
}
