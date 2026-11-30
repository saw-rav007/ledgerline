'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { canonicalJson, hashEvent, toHex } from '@/lib/audit/chain';
import { demoTamper, verifyAudit } from '@/lib/audit/store';
import { auditEvent } from '@/lib/queries/audit';
import { pageDb } from '../data';
import { sequenceNumber } from '../params';
import { auditPayload, type AuditFormState } from './audit-form-data';

const originalPayload = z
  .string()
  .max(250_000)
  .transform((value, ctx) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Invalid audit payload' });
      return z.NEVER;
    }
  })
  .pipe(auditPayload);

const submission = z.discriminatedUnion('intent', [
  z.object({ intent: z.literal('verify') }),
  z.object({ intent: z.literal('tamper'), seq: sequenceNumber, original: originalPayload }),
  z.object({ intent: z.literal('restore'), seq: sequenceNumber, original: originalPayload }),
]);

export async function auditAction(previous: AuditFormState, formData: FormData): Promise<AuditFormState> {
  const parsed = submission.safeParse({
    intent: formData.get('intent'),
    seq: formData.get('seq'),
    original: formData.get('original'),
  });
  if (!parsed.success) return { ...previous, message: 'Invalid audit request.', error: true };
  const { data } = parsed;
  const db = await pageDb();

  if (data.intent === 'verify') {
    const result = await verifyAudit(db);
    return result.ok
      ? {
          restore: previous.restore,
          message: `Chain intact: ${result.count} events, head ${result.head?.hash ?? 'empty'}`,
        }
      : {
          restore: previous.restore,
          error: true,
          message: `Chain broken at seq ${result.brokenSeq} (${result.kind}): ${result.detail}`,
        };
  }

  if (process.env.DEMO_MODE === '0') return { error: true, message: 'The tamper demonstration is disabled.' };

  const { seq, original } = data;
  const event = await auditEvent(db, seq);
  const current = auditPayload.safeParse(event?.payload);
  // The original travels in the form. Check it against the stored event hash before using it.
  if (
    !event ||
    !current.success ||
    toHex(hashEvent(event.prevHash, { ...event, payload: original })) !== toHex(event.hash)
  ) {
    return { ...previous, error: true, message: 'The original payload does not match this event.' };
  }

  const tampered = { ...original, tampered: true };
  const tampering = data.intent === 'tamper';
  if (
    original.tampered === true ||
    canonicalJson(current.data) !== canonicalJson(tampering ? original : tampered)
  ) {
    return { ...previous, error: true, message: 'The event has changed. Check the current audit state.' };
  }

  try {
    await demoTamper(db, seq, tampering ? tampered : original);
  } catch (error) {
    console.error('Audit demo update failed', error);
    return { ...previous, error: true, message: 'The demo audit update could not be applied.' };
  }
  revalidatePath('/audit');
  return tampering
    ? {
        restore: { seq, original: JSON.stringify(original) },
        message: `Event #${seq} changed. Verify the chain to see the break.`,
      }
    : { message: `Event #${seq} restored. Verify the chain again.` };
}
