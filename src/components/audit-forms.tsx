'use client';

import { useActionState } from 'react';
import { auditAction } from '@/app/audit/actions';

export function AuditForms({
  event,
  permalink,
}: {
  event?: { seq: number; original: string };
  permalink: string;
}) {
  const [state, action, pending] = useActionState(auditAction, {}, permalink);
  const target = state.restore ?? event;
  const intent = state.restore ? 'restore' : 'tamper';

  return (
    <>
      <div className="controls">
        <form action={action}>
          <input type="hidden" name="intent" value="verify" />
          <button type="submit" disabled={pending}>
            Verify chain
          </button>
        </form>
        {target && (
          <form action={action}>
            <input type="hidden" name="intent" value={intent} />
            <input type="hidden" name="seq" value={target.seq} />
            <input type="hidden" name="original" value={target.original} />
            <button type="submit" disabled={pending} className="secondary">
              {intent === 'restore' ? 'Restore' : 'Tamper with'} event #{target.seq}
            </button>
          </form>
        )}
      </div>
      {state.message && (
        <p role={state.error ? 'alert' : 'status'} className={state.error ? 'error' : 'status'}>
          {state.message}
        </p>
      )}
    </>
  );
}
