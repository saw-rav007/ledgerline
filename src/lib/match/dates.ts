/** Calendar helpers on ISO dates (YYYY-MM-DD), UTC, no time-zone drift. */
const DAY = 86_400_000;

export function toUtc(iso: string): number {
  const [y, m, d] = iso.split('-').map((p) => parseInt(p, 10));
  return Date.UTC(y!, m! - 1, d!);
}

export const isoOf = (t: number): string => new Date(t).toISOString().slice(0, 10);

const isWeekday = (t: number) => {
  const w = new Date(t).getUTCDay();
  return w !== 0 && w !== 6;
};

/** Signed number of business days from a to b (b later => positive). Weekends do not count. */
export function businessDaysBetween(a: string, b: string): number {
  let ta = toUtc(a);
  let tb = toUtc(b);
  const sign = tb >= ta ? 1 : -1;
  if (sign < 0) [ta, tb] = [tb, ta];
  let n = 0;
  for (let t = ta + DAY; t <= tb; t += DAY) if (isWeekday(t)) n++;
  return sign * n;
}
