'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

export function Navigation({ items }: { items: readonly { href: string; label: string }[] }) {
  const pathname = usePathname();
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    // One scrolling row on phones: keep the current page's link in view (no page scroll).
    const list = listRef.current;
    const current = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (list && current) list.scrollLeft = current.offsetLeft - (list.clientWidth - current.offsetWidth) / 2;
  }, [pathname]);
  return (
    <nav aria-label="Main navigation">
      <ul ref={listRef}>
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
