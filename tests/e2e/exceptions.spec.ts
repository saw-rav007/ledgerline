import { expect, test } from '@playwright/test';

test('resolving a duplicate payment keeps the ledger balanced and writes an audit event', async ({
  page,
}) => {
  const newestEvent = page
    .getByRole('table', { name: 'Audit events, newest first' })
    .getByRole('row')
    .filter({ has: page.getByRole('cell') })
    .first();
  const newestSequence = newestEvent.getByRole('cell').first();
  await page.goto('/audit');
  const sequenceBefore = Number(await newestSequence.innerText());
  expect(sequenceBefore).toBeGreaterThan(0);

  await page.goto('/exceptions?type=DUPLICATE_PAYMENT&status=open');
  const queue = page.getByRole('table', { name: 'Exception queue' });
  const refund = page.getByRole('button', { name: /^Record refund payable\b/ });
  const candidate = queue.getByRole('row').filter({ has: refund }).first();
  const bankReference = await candidate.getByRole('link').innerText();
  const exception = queue.getByRole('row').filter({
    has: page.getByRole('link', { name: bankReference, exact: true }),
  });
  await expect(exception.getByRole('cell', { name: 'open', exact: true })).toBeVisible();
  await exception.getByRole('button', { name: /^Record refund payable\b/ }).click();
  await expect(exception).toHaveCount(0);

  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('resolved');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/\/exceptions\?.*\bstatus=resolved\b/);
  await expect(exception.getByRole('cell', { name: 'resolved', exact: true })).toBeVisible();

  await page.goto('/ledger');
  await expect(page.getByRole('status')).toHaveText('Difference: $0.00 — balanced');

  await page.goto('/audit');
  expect(Number(await newestSequence.innerText())).toBeGreaterThan(sequenceBefore);
  await expect(newestEvent.getByRole('cell', { name: 'resolve_exception', exact: true })).toBeVisible();
  const payload = newestEvent.getByRole('cell', { name: /\btype DUPLICATE_PAYMENT\b/ });
  await expect(payload).toContainText('action refund_payable');
});
