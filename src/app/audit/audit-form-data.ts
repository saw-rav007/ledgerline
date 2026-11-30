import { z } from 'zod';
import type { Json } from '@/lib/audit/chain';

const json: z.ZodType<Json> = z.lazy(() =>
  z.union([z.null(), z.boolean(), z.int(), z.string(), z.array(json), z.record(z.string(), json)]),
);

export const auditPayload = z.record(z.string(), json);

export type AuditFormState = {
  message?: string;
  error?: boolean;
  restore?: { seq: number; original: string };
};
