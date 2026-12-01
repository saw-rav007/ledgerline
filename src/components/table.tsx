import type { ReactNode } from 'react';

export type Column<T> = {
  label: string;
  render: (row: T) => ReactNode;
  numeric?: boolean;
};

export function Table<T>({
  caption,
  columns,
  rows,
  rowKey,
  footer,
  empty = 'No records found.',
}: {
  caption: string;
  columns: Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string | number;
  footer?: ReactNode;
  empty?: string;
}) {
  return (
    <div role="region" aria-label={caption} tabIndex={0} className="overflow-x-auto table-region">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {columns.map(({ label, numeric }) => (
              <th key={label} scope="col" className={numeric ? 'numeric' : undefined}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="empty-cell">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map(({ label, render, numeric }) => (
                  <td key={label} data-label={label} className={numeric ? 'numeric' : undefined}>
                    {render(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
    </div>
  );
}
