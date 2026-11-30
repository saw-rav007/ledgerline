import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

const metric = z.object({
  value: z.union([z.number(), z.string(), z.boolean()]),
  unit: z.string(),
  method: z.string().min(1),
});

const mobileMetric = z.union([z.number(), metric]);
const proofSchema = z.object({
  generatedAt: z.iso.datetime({ offset: true }).optional(),
  commit: z
    .string()
    .regex(/^[0-9a-f]{7,40}$/)
    .optional(),
  domain: z
    .object({
      autoMatchPrecision: metric.optional(),
      exceptionRecall: metric.optional(),
      reconcileSeconds: metric.optional(),
      tamperCasesDetected: metric.optional(),
      trialBalanceCents: metric.extend({ value: z.int() }).optional(),
    })
    .optional(),
  lighthouse: z
    .object({
      runs: z.int().positive().optional(),
      method: z.string().optional(),
      mobile: z
        .object({
          method: z.string().optional(),
          performance: mobileMetric.optional(),
          accessibility: mobileMetric.optional(),
        })
        .optional(),
    })
    .optional(),
});

export async function readProof() {
  try {
    const contents = await readFile(join(process.cwd(), 'proof', 'proof.json'), 'utf8');
    return proofSchema.safeParse(JSON.parse(contents)).data ?? null;
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
