'use client';

import { useActionState } from 'react';
import { loadSampleAction } from '@/app/imports/actions';

export function SampleImportForm() {
  const [result, action, pending] = useActionState(loadSampleAction, null);
  return (
    <>
      <form action={action}>
        <button type="submit" disabled={pending}>
          {pending ? 'Loading sample files…' : 'Load sample files'}
        </button>
      </form>
      {result &&
        ('error' in result ? (
          <p className="error" role="alert">
            {result.error}
          </p>
        ) : (
          <details open className="sample-results">
            <summary>Sample file results ({result.files.length})</summary>
            <ul className="compact-list">
              {result.files.map((file) => (
                <li key={file.fileId}>
                  <strong>{file.filename}</strong> ·{' '}
                  {file.status === 'imported' ? 'Imported' : 'Already imported'}
                  {' · '}
                  {file.rowsOk} ok · {file.rowsDuplicate} duplicate · {file.rowsQuarantined} quarantined
                </li>
              ))}
            </ul>
          </details>
        ))}
    </>
  );
}
