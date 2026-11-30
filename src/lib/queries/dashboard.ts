import { sql } from 'drizzle-orm';
import { rowsOf, type Db } from '@/lib/db/types';
import { accountBalance } from '@/lib/ledger/journal';
import { cents } from '@/lib/money';
import type { ExceptionType } from '@/lib/db/schema';

export async function dashboardCash(db: Db) {
  const [received, posted, unreconciled] = await Promise.all([
    db.execute(sql`select coalesce(sum(amount_cents), 0)::text as amount from bank_lines`),
    accountBalance(db, '1000'),
    db.execute(sql`
      select coalesce(sum(l.debit_cents - l.credit_cents)
                       filter (where a.code = '1900'), 0)::text as suspense,
             coalesce(sum(l.debit_cents - l.credit_cents)
                       filter (where a.code like '1100:%'), 0)::text as clearing
      from accounts a join journal_lines l on l.account_id = a.id
      where a.code = '1900' or a.code like '1100:%'
    `),
  ]);
  const [balances] = rowsOf<{ suspense: string; clearing: string }>(unreconciled);
  const suspense = cents(balances?.suspense ?? '0');
  const clearing = cents(balances?.clearing ?? '0');
  return {
    received: cents(rowsOf<{ amount: string }>(received)[0]?.amount ?? '0'),
    posted,
    suspense,
    clearing,
    unreconciled: cents(suspense + clearing),
  };
}

export async function dashboardExceptions(db: Db) {
  const result = await db.execute(sql`
    select type, count(*)::int as count, sum(amount_cents)::text as amount
    from exceptions where status = 'open' group by type order by type
  `);
  return rowsOf<{ type: ExceptionType; count: number; amount: string }>(result).map((row) => ({
    ...row,
    amount: cents(row.amount),
  }));
}

export async function arAging(db: Db) {
  const result = await db.execute(sql`
    with cutoff as (
      select greatest((select max(posted_on) from bank_lines),
                      (select max(paid_on) from remits)) as as_of
    ), open_claims as (
      select c.payer_id, c.dos, sum(l.debit_cents - l.credit_cents) as balance
      from accounts a
      join journal_lines l on l.account_id = a.id
      join journal_entries e on e.id = l.entry_id
      join charges c on c.claim_id = e.source_ref
      where a.code like '1200:%'
      group by c.claim_id, c.payer_id, c.dos
      having sum(l.debit_cents - l.credit_cents) <> 0
    ), aging as (
      select payer_id,
        coalesce(sum(balance) filter (where as_of - dos <= 30), 0)::text as current,
        coalesce(sum(balance) filter (where as_of - dos between 31 and 60), 0)::text as days31,
        coalesce(sum(balance) filter (where as_of - dos between 61 and 90), 0)::text as days61,
        coalesce(sum(balance) filter (where as_of - dos > 90), 0)::text as days90,
        sum(balance)::text as total
      from open_claims cross join cutoff where as_of is not null group by payer_id
    )
    select cutoff.as_of::text as "asOf", aging.*
    from cutoff left join aging on true order by payer_id
  `);
  const rows = rowsOf<{
    asOf: string | null;
    payer_id: string | null;
    current: string;
    days31: string;
    days61: string;
    days90: string;
    total: string;
  }>(result);
  return {
    asOf: rows[0]?.asOf ?? null,
    payers: rows.flatMap((r) =>
      r.payer_id === null
        ? []
        : [
            {
              payerId: r.payer_id,
              current: cents(r.current),
              days31: cents(r.days31),
              days61: cents(r.days61),
              days90: cents(r.days90),
              total: cents(r.total),
            },
          ],
    ),
  };
}
