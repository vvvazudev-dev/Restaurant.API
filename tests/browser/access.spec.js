import { expect, test } from '@playwright/test';
import { authenticatorCode, checkAccessibility, submitPassword } from './fixture.js';

test('Global Admin confirms and saves a versioned permission set', async ({ page }, info) => {
  await page.goto('/global-admin/');
  await submitPassword(page, 'admin@foundation.example.test');
  await page.getByLabel('Authenticator code').fill(authenticatorCode(process.env.FOUNDATION_BROWSER_TOTP));
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Audit and permissions', exact: true }).click();
  await page.getByLabel('Search administrators by name, email or ID').fill('admin@foundation.example.test');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('list', { name: 'Administrator directory cards' }).getByRole('button').first().click();
  await page.getByRole('button', { name: /Select permissions ·/ }).click();
  const permission = page.getByRole('checkbox', { name: 'saas.tenants.read', exact: true });
  await expect(permission).not.toBeChecked();
  await permission.check();
  await page.getByRole('button', { name: /Done ·/ }).click();
  await page.getByRole('button', { name: 'Review and save permissions' }).click();
  await expect(page.getByRole('button', { name: 'Confirm and save permissions' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm and save permissions' }).click();
  await expect(page.getByText('Administrator permissions saved.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reload current permissions' }).click();
  await page.getByRole('button', { name: /Select permissions ·/ }).click();
  await expect(permission).toBeChecked();
  await page.getByRole('button', { name: /Done ·/ }).click();
  await checkAccessibility(page);
  await page.screenshot({ path: info.outputPath('administrator-access.png') });
});
