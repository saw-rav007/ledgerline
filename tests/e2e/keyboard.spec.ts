import { expect, test } from '@playwright/test';

const tables = [
  { path: '/ledger', name: 'Trial balance', destination: '/ledger/' },
  {
    path: '/exceptions?type=UNMATCHED_DEPOSIT&status=open',
    name: 'Exception queue',
    destination: '/deposits/',
  },
];

for (const { path, name, destination } of tables) {
  test(`A7: keyboard reaches ${name} and opens its first link`, async ({ page }) => {
    await page.goto(path);
    const region = page.getByRole('region', { name, exact: true });
    await expect(region).toHaveCSS('overflow-x', 'auto');

    for (let presses = 0; presses < 25; presses++) {
      await page.keyboard.press('Tab');
      if (await region.evaluate((node) => node === node.ownerDocument.activeElement)) break;
    }
    await expect(region).toBeFocused();
    await expect(region).not.toHaveCSS('outline-style', 'none');

    const firstControl = region.getByRole('link').or(region.getByRole('button')).first();
    await page.keyboard.press('Tab');
    await expect(firstControl).toBeFocused();
    await expect(firstControl).not.toHaveCSS('outline-style', 'none');

    const link = region.getByRole('link').first();
    await expect(link).toBeFocused();
    const href = await link.getAttribute('href');
    if (!href) throw new Error(`First link in ${name} has no destination`);
    expect(href.startsWith(destination)).toBe(true);
    const linkText = await link.innerText();

    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new URL(href, page.url()).href);
    await expect(page.getByRole('heading', { level: 1, name: linkText })).toBeVisible();
  });
}
