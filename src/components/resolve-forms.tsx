'use client';

import { useActionState } from 'react';
import { resolveAction } from '@/app/exceptions/actions';

export type ResolveFormOption = {
  text: string;
  resolution: string;
  description?: string;
};

export function ResolveForms({ id, options }: { id: string; options: ResolveFormOption[] }) {
  const [error, action, pending] = useActionState(resolveAction, null);
  return (
    <div className="resolution">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {options.map(({ text, resolution, description }, index) => (
        <form key={index} action={action}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="resolution" value={resolution} />
          <button type="submit" disabled={pending}>
            {text}
          </button>
          {description && <p>{description}</p>}
        </form>
      ))}
    </div>
  );
}
