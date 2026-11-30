import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  bankLines,
  exceptions,
  matches,
  remits,
  type ExceptionStatus,
  type ExceptionType,
} from '@/lib/db/schema';
import type { Db } from '@/lib/db/types';
import { PAGE_LIMIT, pageOffset, paginate } from './pagination';

export const exceptionRefs = z.object({
  depositId: z.uuid().optional(),
  remitClaimId: z.uuid().optional(),
  bankRef: z.string().optional(),
  trace: z.string().optional(),
  claimId: z.string().optional(),
  refClaimId: z.string().nullable().optional(),
  reason: z.string().optional(),
});

export const exceptionSuggestion = z.object({
  action: z.string(),
  label: z.string().optional(),
  score: z.number().int().min(0).max(10000),
  remitIds: z.array(z.uuid()).optional(),
  traces: z.array(z.string()).optional(),
  trace: z.string().optional(),
  claimId: z.string().optional(),
  chargeId: z.uuid().optional(),
  components: z.record(z.string(), z.int()).optional(),
  differenceCents: z.int().optional(),
});

export async function matchingDeposits(db: Db, exceptionIds: string[]) {
  if (!exceptionIds.length) return [];
  return db
    .selectDistinct({
      exceptionId: exceptions.id,
      id: bankLines.id,
      bankRef: bankLines.bankRef,
    })
    .from(exceptions)
    .innerJoin(remits, sql`${exceptions.refs}->>'remitId' = ${remits.id}::text`)
    .innerJoin(
      bankLines,
      and(eq(bankLines.payerId, remits.payerId), eq(bankLines.amountCents, remits.paidTotalCents)),
    )
    .where(
      and(
        inArray(exceptions.id, exceptionIds),
        eq(exceptions.type, 'UNMATCHED_REMIT'),
        sql`
      exists (select 1 from exceptions e
              where e.status = 'open' and e.type in ('UNMATCHED_DEPOSIT', 'AMBIGUOUS_MATCH')
              and e.refs->>'depositId' = ${bankLines.id}::text)
      and not exists (select 1 from ${matches} m
                      where m.kind = 'deposit_remit' and m.left_id = ${bankLines.id})
    `,
      ),
    )
    .orderBy(bankLines.bankRef, bankLines.id);
}

export async function listExceptions(
  db: Db,
  page = 1,
  filters: { type?: ExceptionType; status?: ExceptionStatus } = {},
) {
  const result = paginate(
    await db
      .select()
      .from(exceptions)
      .where(
        and(
          filters.type ? eq(exceptions.type, filters.type) : undefined,
          filters.status ? eq(exceptions.status, filters.status) : undefined,
        ),
      )
      .orderBy(desc(exceptions.createdAt), desc(exceptions.id))
      .limit(PAGE_LIMIT)
      .offset(pageOffset(page)),
  );

  const unmatchedIds = result.rows
    .filter((row) => row.status === 'open' && row.type === 'UNMATCHED_REMIT')
    .map((row) => row.id);
  const candidates = await matchingDeposits(db, unmatchedIds);
  const byException = new Map<string, typeof candidates>();
  for (const candidate of candidates) {
    const group = byException.get(candidate.exceptionId) ?? [];
    group.push(candidate);
    byException.set(candidate.exceptionId, group);
  }
  return {
    ...result,
    rows: result.rows.map((row) => ({
      ...row,
      refs: exceptionRefs.safeParse(row.refs).data ?? {},
      suggestions: Array.isArray(row.suggestion)
        ? row.suggestion.flatMap((value) => {
            const parsed = exceptionSuggestion.safeParse(value);
            return parsed.success ? [parsed.data] : [];
          })
        : [],
      deposits: byException.get(row.id) ?? [],
    })),
  };
}

export type ExceptionRow = Awaited<ReturnType<typeof listExceptions>>['rows'][number];
