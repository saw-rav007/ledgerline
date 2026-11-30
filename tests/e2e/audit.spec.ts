import { expect, test } from '@playwright/test';

test('verifies the audit chain, detects the changed event and verifies its restoration', async ({ page }) => {
  await page.goto('/audit');
  const verification = page.getByRole('region', { name: 'Chain verification' });
  const verify = verification.getByRole('button', { name: 'Verify chain', exact: true });
  const status = verification.getByRole('status');

  await verify.click();
  await expect(status).toHaveText(/^Chain intact: \d+ events, head /);
  const intact = await status.innerText();

  const seq = await verification.getByRole('spinbutton', { name: 'Event sequence' }).inputValue();
  expect(seq).toMatch(/^[1-9]\d*$/);
  const tamper = verification.getByRole('button', { name: `Tamper with event #${seq}`, exact: true });
  const restore = verification.getByRole('button', { name: `Restore event #${seq}`, exact: true });

  await tamper.click();
  await expect(restore).toBeVisible();
  try {
    await expect(status).toHaveText(`Event #${seq} changed. Verify the chain to see the break.`);
    await verify.click();
    await expect(verification.getByRole('alert')).toContainText(`Chain broken at seq ${seq} (modified):`);
  } finally {
    await restore.click();
    await expect(status).toHaveText(`Event #${seq} restored. Verify the chain again.`);
  }

  await verify.click();
  await expect(status).toHaveText(intact);
});
