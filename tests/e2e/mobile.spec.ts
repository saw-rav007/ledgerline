import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 375, height: 812 } });

for (const route of ['/', '/exceptions', '/ledger', '/audit', '/deposits', '/remittances', '/claims']) {
  test(`${route} fits a 375 px phone: one-row nav, no sideways page scroll, axe clean`, async ({ page }) => {
    await page.goto(route);
    const nav = page.getByRole('navigation', { name: 'Main navigation' }).locator('ul');
    expect((await nav.boundingBox())?.height ?? 999).toBeLessThan(70);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    // Every table cell stays inside the viewport (stacked cards, nothing cut off).
    const cut = await page.evaluate(
      () =>
        [...document.querySelectorAll('.table-region td')].filter(
          (td) => td.getBoundingClientRect().right > window.innerWidth + 1,
        ).length,
    );
    expect(cut).toBe(0);
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(violations).toEqual([]);
  });
}
