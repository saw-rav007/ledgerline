export const PAGE_SIZE = 100;
export const PAGE_LIMIT = PAGE_SIZE + 1;

export function pageOffset(page: number) {
  return (page - 1) * PAGE_SIZE;
}

export function paginate<T>(rows: T[]) {
  return { rows: rows.slice(0, PAGE_SIZE), hasNext: rows.length > PAGE_SIZE };
}
