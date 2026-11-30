import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Ledgerline',
};

const navigation = [
  { href: '/', label: 'Overview' },
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/imports', label: 'Imports' },
  { href: '/deposits', label: 'Deposits' },
  { href: '/remittances', label: 'Remittances' },
  { href: '/claims', label: 'Claims' },
  { href: '/exceptions', label: 'Exceptions' },
  { href: '/ledger', label: 'Ledger' },
  { href: '/audit', label: 'Audit' },
];

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Render per request so Next can apply the CSP nonce to its scripts.
  void (await headers()).get('x-nonce');

  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main-content">
          Skip to main content
        </a>
        <header>
          <p className="concept-banner">
            Concept build by Shipwright Labs · all data is synthetic · Maple Row Physio is fictional
          </p>
          <nav aria-label="Main navigation">
            <ul>
              {navigation.map(({ href, label }) => (
                <li key={href}>
                  <Link href={href}>{label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        </header>
        <main id="main-content" tabIndex={-1}>
          {children}
        </main>
      </body>
    </html>
  );
}
