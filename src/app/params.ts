import { notFound } from 'next/navigation';
import { z } from 'zod';

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export const pageNumber = z
  .string()
  .regex(/^[1-9][0-9]{0,8}$/)
  .transform(Number)
  .prefault('1');
export const sequenceNumber = z
  .string()
  .regex(/^[1-9][0-9]{0,15}$/)
  .transform(Number)
  .pipe(z.int().positive());
export const claimIdParam = z.string().regex(/^[A-Z0-9]{4,20}$/);
// Both groups in the account-code format have bounded lengths.
// eslint-disable-next-line security/detect-unsafe-regex
export const accountCode = z.string().regex(/^[0-9]{4}(:[A-Z0-9]{1,8})?$/);
export const pageParams = z.object({ page: pageNumber });

export function parseOr404<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) notFound();
  return result.data;
}
