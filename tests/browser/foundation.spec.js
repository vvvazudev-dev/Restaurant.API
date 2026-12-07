import { expect, test } from '@playwright/test';
import { submitAuthenticator, checkAccessibility, submitPassword } from './fixture.js';

const portalFixture = 'portal@foundation.example.test';
const adminFixture = 'admin@foundation.example.test';

test('Customer loads an accessible anonymous PWA and reaches the API', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Restaurant dining' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Connected');
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  await expect.poll(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration?.active?.state;
  })).toBe('activated');
  await checkAccessibility(page);
  await page.screenshot({ path: info.outputPath('customer.png') });
});

test('Portal protects the session, permits scoped staff, and signs out', async ({ page, context }, info) => {
  await page.goto('/portal/');
  await expect(page.getByRole('heading', { name: 'Menu Management' })).toBeVisible();
  await checkAccessibility(page);
  await submitPassword(page, portalFixture);
  await expect(page.getByRole('region', { name: 'Session' }).getByRole('status'))
    .toHaveText('Signed in as Foundation staff');

  const cookies = await context.cookies();
  const browserSession = cookies.find(({ name }) => name === '__Host-restaurant-session');
  const issuerSession = cookies.find(({ name }) => name === '__Host-restaurant-identity');
  expect(browserSession).toMatchObject({ httpOnly: true, secure: true, path: '/' });
  expect(issuerSession).toMatchObject({ httpOnly: true, secure: true, path: '/' });
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  await checkAccessibility(page);
  await page.screenshot({ path: info.outputPath('portal.png') });

  await page.goto('/global-admin/');
  await expect(page.getByRole('alert')).toHaveText('Your account does not have access to this application.');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();

  const response = await page.request.get('/api/v1/session');
  expect(await response.json()).toEqual({ authenticated: false, displayName: null });

  await context.addCookies([issuerSession]);
  await page.goto('/portal/');
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('Global Admin requires TOTP before granting application access', async ({ page }, info) => {
  await page.goto('/global-admin/');
  await expect(page.getByRole('heading', { name: 'Global administration' })).toBeVisible();
  await checkAccessibility(page);
  await submitPassword(page, adminFixture);
  await expect(page.getByRole('heading', { name: 'Verify your sign-in' })).toBeVisible();

  const access = await page.request.get('/api/v1/session/access?app=globalAdmin');
  expect(access.status()).toBe(401);
  await submitAuthenticator(page);
  await expect(page.getByRole('region', { name: 'Session' }).getByRole('status'))
    .toHaveText('Signed in as Foundation admin');
  await page.screenshot({ path: info.outputPath('global-admin.png') });
});
