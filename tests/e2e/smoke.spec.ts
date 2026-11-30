import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const routes = [
  ['/', 'Ledgerline'],
  ['/dashboard', 'Dashboard'],
  ['/imports', 'Imports'],
  ['/deposits', 'Deposits'],
  ['/remittances', 'Remittances'],
  ['/claims', 'Claims'],
  ['/exceptions', 'Exceptions'],
  ['/ledger', 'Ledger'],
  ['/audit', 'Audit'],
] as const;

for (const [route, title] of routes) {
  test(`${route} renders and passes the WCAG axe checks`, async ({ page }) => {
    const response = await page.goto(route);
    expect(response?.status()).toBe(200);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
    await expect(page.getByRole('banner').getByText('all data is synthetic')).toBeVisible();

    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(violations).toEqual([]);
  });
}

test('the Start here walkthrough links open the three demo pages', async ({ page }) => {
  const steps = [
    ['Import the sample bank file', '/imports', 'Imports'],
    ['See the matches and the flagged exceptions', '/exceptions', 'Exceptions'],
    ['Open the audit trail and check nothing was changed', '/audit', 'Audit'],
  ] as const;
  const strip = page.getByRole('region', { name: 'Start here: try it in 60 seconds' });

  for (const [name, route, heading] of steps) {
    await page.goto('/');
    await expect(strip).toBeVisible();
    await expect(strip.getByRole('link')).toHaveCount(steps.length);
    const link = strip.getByRole('link', { name, exact: true });
    await expect(link).toHaveAttribute('href', route);

    const [response] = await Promise.all([
      page.waitForResponse((res) => new URL(res.url()).pathname === route),
      link.click(),
    ]);
    expect(response.status()).toBe(200);
    await expect(page).toHaveURL(new URL(route, response.url()).href);
    await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
  }
});
