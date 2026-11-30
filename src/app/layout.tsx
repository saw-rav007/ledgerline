import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { Navigation } from '@/components/navigation';
import { navigation } from './navigation';
import './globals.css';

export const metadata: Metadata = {
  title: 'Ledgerline',
};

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
          <Navigation items={navigation} />
        </header>
        <main id="main-content" tabIndex={-1}>
          {children}
        </main>
      </body>
    </html>
  );
}
