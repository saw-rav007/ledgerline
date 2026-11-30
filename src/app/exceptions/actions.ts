'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ResolveError, resolveException, resolveInput } from '@/lib/exceptions/resolve';
import { matchingDeposits } from '@/lib/queries/exceptions';
import { pageDb } from '../data';

const submission = z.object({
  id: z.uuid(),
  resolution: z
    .string()
    .max(512)
    .transform((value, ctx) => {
      try {
        return JSON.parse(value) as unknown;
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Invalid resolution' });
        return z.NEVER;
      }
    })
    .pipe(resolveInput),
});

export async function resolveAction(_previous: string | null, formData: FormData): Promise<string | null> {
  const parsed = submission.safeParse({ id: formData.get('id'), resolution: formData.get('resolution') });
  if (!parsed.success) return 'Invalid exception or resolution.';
  const { id, resolution } = parsed.data;
  const db = await pageDb();

  try {
    if (resolution.action === 'match_deposit') {
      const candidates = await matchingDeposits(db, [id]);
      if (!candidates.some((candidate) => candidate.id === resolution.depositId)) {
        throw new ResolveError('Choose an open deposit for the same payer and amount.');
      }
    }
    await resolveException(db, id, resolution, 'demo-user');
  } catch (error) {
    if (error instanceof ResolveError) return error.message;
    throw error;
  }
  for (const path of [
    '/exceptions',
    '/dashboard',
    '/deposits',
    '/remittances',
    '/claims',
    '/ledger',
    '/audit',
  ]) {
    revalidatePath(path);
  }
  return null;
}
