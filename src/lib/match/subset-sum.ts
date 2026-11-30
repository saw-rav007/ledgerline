/**
 * Bounded subset-sum for lump deposits. [lead]
 * Finds subsets of size 1..maxSize whose amounts sum exactly to `target` (integer cents).
 * Amounts must be positive; candidates are pre-filtered (same payer, date window) so n is small.
 * Stops after `maxSolutions` so callers can tell "exactly one" from "several" cheaply.
 */
export interface SubsetItem {
  id: string;
  amount: number; // cents, > 0
}

export function findSubsets<T extends SubsetItem>(
  items: T[],
  target: number,
  maxSize = 6,
  maxSolutions = 6,
): { solutions: T[][]; exhausted: boolean } {
  if (!Number.isSafeInteger(target) || target <= 0) return { solutions: [], exhausted: false };
  const sorted = items
    .filter((i) => i.amount > 0 && i.amount <= target)
    .sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id));
  // suffix sums let us prune branches that can no longer reach the target
  const suffix = new Array<number>(sorted.length + 1).fill(0);
  for (let i = sorted.length - 1; i >= 0; i--) suffix[i] = suffix[i + 1]! + sorted[i]!.amount;

  const out: T[][] = [];
  const pick: T[] = [];
  let steps = 0;
  const STEP_LIMIT = 200_000;
  const dfs = (start: number, remaining: number): void => {
    if (out.length >= maxSolutions || ++steps > STEP_LIMIT) return;
    if (remaining === 0) {
      out.push([...pick]);
      return;
    }
    if (pick.length === maxSize) return;
    for (let i = start; i < sorted.length; i++) {
      const it = sorted[i]!;
      if (it.amount > remaining) continue;
      if (suffix[i]! < remaining) return;
      pick.push(it);
      dfs(i + 1, remaining - it.amount);
      pick.pop();
      if (out.length >= maxSolutions) return;
    }
  };
  dfs(0, target);
  // exhausted => the search was cut short; callers must treat the result as ambiguous
  return { solutions: out, exhausted: steps > STEP_LIMIT };
}
