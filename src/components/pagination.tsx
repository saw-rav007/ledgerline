import Link from 'next/link';

export function Pagination({
  path,
  label,
  page,
  hasNext,
  param = 'page',
  params = {},
}: {
  path: string;
  label: string;
  page: number;
  hasNext: boolean;
  param?: string;
  params?: Record<string, number | string | undefined>;
}) {
  if (page === 1 && !hasNext) return null;

  function href(target: number) {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...params, [param]: target })) {
      if (value !== undefined) search.set(key, String(value));
    }
    return path + '?' + search;
  }

  return (
    <nav className="pagination" aria-label={label + ' pagination'}>
      {page > 1 && (
        <Link href={href(page - 1)} rel="prev" prefetch={false}>
          Previous
        </Link>
      )}
      <span>Page {page}</span>
      {hasNext && (
        <Link href={href(page + 1)} rel="next" prefetch={false}>
          Next
        </Link>
      )}
    </nav>
  );
}
