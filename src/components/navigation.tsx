'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function Navigation({ items }: { items: readonly { href: string; label: string }[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main navigation">
      <ul>
        {items.map(({ href, label }) => (
          <li key={href}>
            <Link
              href={href}
              prefetch={false}
              aria-current={
                pathname === href || (href !== '/' && pathname.startsWith(href + '/')) ? 'page' : undefined
              }
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
