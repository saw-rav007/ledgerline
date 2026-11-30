import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';

/** Works for both drivers (PGlite, Neon serverless) and inside transactions. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = PgDatabase<PgQueryResultHKT, any>;

/** Rows from db.execute(): both drivers return `{ rows }`. */
export function rowsOf<T>(result: unknown): T[] {
  return ((result as { rows?: T[] }).rows ?? []) as T[];
}
