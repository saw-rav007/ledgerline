import { readdir } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

async function countImportHistory(page: Page) {
  const rows = page
    .getByRole('table', { name: 'Import history' })
    .locator('tbody')
    .getByRole('row')
    .filter({
      hasNot: page.getByRole('cell', { name: 'No records found.', exact: true }),
    });
  const next = page
    .getByRole('navigation', { name: 'Import history pagination' })
    .getByRole('link', { name: 'Next', exact: true });

  let count = await rows.count();
  while (await next.isVisible()) {
    const href = await next.getAttribute('href');
    if (!href) throw new Error('Import history Next link has no destination');
    await page.goto(new URL(href, page.url()).href);
    count += await rows.count();
  }
  return count;
}

test('A3: re-importing sample files leaves import history and ledger totals unchanged', async ({ page }) => {
  const samples = (await readdir('fixtures/sample')).filter((name) => /\.(csv|835)$/.test(name));
  expect(samples.length).toBeGreaterThan(0);

  await page.goto('/imports');
  const historyCount = await countImportHistory(page);
  expect(historyCount).toBeGreaterThan(0);

  // The journal is paginated without a total count. Use the trial balance's all-accounts debit total.
  const totalDebit = page
    .getByRole('table', { name: 'Trial balance' })
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: 'Total across all accounts', exact: true }) })
    .getByRole('cell')
    .first();
  await page.goto('/ledger');
  const debitBefore = await totalDebit.innerText();
  expect(debitBefore).toMatch(/^\$[\d,]+\.\d{2}$/);

  await page.goto('/imports');
  const sampleFiles = page.getByRole('region', { name: 'Sample files', exact: true });
  await sampleFiles.getByRole('button', { name: 'Load sample files' }).click();
  await expect(sampleFiles.getByRole('listitem')).toHaveText(
    samples.map(() => /·\s*Already imported\s*·/),
    { timeout: 25_000 },
  );

  const upload = page.getByRole('region', { name: 'Upload a file' });
  await upload.getByLabel('Synthetic source file').setInputFiles('fixtures/sample/charges.csv');
  await upload.getByRole('button', { name: 'Import and reconcile' }).click();
  await expect(upload.getByRole('status')).toHaveText(/^Already imported — nothing changed \(file hash /);

  await page.reload();
  expect(await countImportHistory(page)).toBe(historyCount);
  await page.goto('/ledger');
  await expect(totalDebit).toHaveText(debitBefore);
});
