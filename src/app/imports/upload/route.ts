import { revalidatePath } from 'next/cache';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { importFile } from '@/lib/ingest/import';
import { IngestError } from '@/lib/ingest/validation';
import { reconcile } from '@/lib/match/reconcile';
import { pageDb } from '../../data';

const maxFileBytes = 5 * 1024 * 1024;
const maxBodyBytes = maxFileBytes + 64 * 1024;
const uploadFile = z
  .file()
  .min(1)
  .max(maxFileBytes)
  .refine((file) => file.name.length <= 244 && /\.(csv|835)$/i.test(file.name));

// The native multipart form needs a larger body than the default Server Action limit.
async function boundedForm(request: Request) {
  const contentType = request.headers.get('content-type');
  if (!contentType?.toLowerCase().startsWith('multipart/form-data;') || !request.body) return null;
  const reader = request.body.getReader();
  const pieces: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) {
        await reader.cancel();
        return null;
      }
      pieces.push(new Uint8Array(value));
    }
    return await new Response(new Blob(pieces), { headers: { 'content-type': contentType } }).formData();
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function back(params: Record<string, string>) {
  return new Response(null, {
    status: 303,
    headers: { location: '/imports?' + new URLSearchParams(params) },
  });
}

const httpOrigin = z.url({ protocol: /^https?$/ }).transform((value) => new URL(value).host);

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host;
  const fetchSite = request.headers.get('sec-fetch-site');
  if (
    (origin && httpOrigin.safeParse(origin).data !== host) ||
    (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')
  ) {
    return new Response('Forbidden', { status: 403 });
  }

  const form = await boundedForm(request);
  const files = form?.getAll('file') ?? [];
  const parsed = uploadFile.safeParse(files.length === 1 ? files[0] : null);
  if (!parsed.success) return back({ error: 'invalid' });

  const db = await pageDb();
  const actor = 'demo-user';
  try {
    const { name: filename } = parsed.data;
    const result = await importFile(db, { filename, content: await parsed.data.text() }, actor);
    const reconciliation = await reconcile(db, { actor });
    for (const path of [
      '/imports',
      '/dashboard',
      '/deposits',
      '/remittances',
      '/claims',
      '/exceptions',
      '/ledger',
      '/audit',
    ]) {
      revalidatePath(path);
    }
    const completedPendingWork =
      reconciliation.entriesPosted > 0 ||
      reconciliation.newMatches.depositRemit > 0 ||
      reconciliation.newMatches.remitClaimCharge > 0 ||
      reconciliation.exceptionsAutoResolved > 0;
    const status =
      result.status === 'already_imported' && completedPendingWork
        ? 'already_imported_reconciled'
        : result.status;
    return back({ result: status, hash: result.fileSha256 });
  } catch (error) {
    if (error instanceof IngestError) return back({ error: 'format' });
    console.error('Upload or reconciliation failed', error);
    return back({ error: 'failed' });
  }
}
