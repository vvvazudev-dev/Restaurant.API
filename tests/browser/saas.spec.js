import { expect, test } from '@playwright/test';
import { authenticatorCode, checkAccessibility, submitPassword, verificationCode } from './fixture.js';

const ownerEmail = 'owner@saas.example.test';
const adminEmail = 'admin@foundation.example.test';

test('An owner verifies their address and resumes saved onboarding', async ({ page }, info) => {
  await page.goto('/portal/');
  await expect(page.getByRole('heading', { name: 'Restaurant owner registration' })).toBeVisible();
  await page.locator('#owner-signup-name').fill('SaaS browser restaurant');
  await page.locator('#owner-signup-email').fill(ownerEmail);
  await page.getByRole('button', { name: 'Request verification' }).click();
  await expect(page.getByText(/check your email for a verification code/)).toBeVisible();

  let token;
  await expect.poll(async () => {
    token = await verificationCode(ownerEmail);
    return Boolean(token);
  }).toBe(true);
  await page.locator('#owner-verify-token').fill(token);
  await page.locator('#owner-verify-displayName').fill('SaaS browser owner');
  await page.locator('#owner-verify-password').fill(process.env.FOUNDATION_BROWSER_PASSWORD);
  await page.getByRole('button', { name: 'Verify email' }).click();
  await expect(page.getByText(/Email verified/)).toBeVisible();

  await submitPassword(page, ownerEmail);
  await expect(page.getByRole('heading', { name: 'Restaurant subscription and onboarding' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Restaurant details/ })).toBeVisible();
  await page.locator('#owner-onboarding-step').selectOption('menu');
  await page.locator('#owner-onboarding-completed').selectOption('true');
  await page.getByRole('button', { name: 'Save step' }).click();
  await expect(page.getByRole('row', { name: /^(?:Step )?Menu (?:Status )?Complete$/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('row', { name: /^(?:Step )?Menu (?:Status )?Complete$/ })).toBeVisible();
  await checkAccessibility(page);
  await page.screenshot({ path: info.outputPath('saas-owner-onboarding.png') });
});

test('An explicitly permitted Global Admin configures a subscription plan', async ({ page }, info) => {
  await page.goto('/global-admin/');
  await submitPassword(page, adminEmail);
  await page.getByLabel('Authenticator code').fill(authenticatorCode(process.env.FOUNDATION_BROWSER_TOTP));
  await page.getByRole('button', { name: 'Continue' }).click();

  await page.getByRole('button', { name: 'Plans', exact: true }).click();
  await page.locator('#admin-create-plan-name').fill('Browser annual plan');
  await page.locator('#admin-create-plan-tier').fill('Standard');
  await page.locator('#admin-create-plan-billingCycle').selectOption('annual');
  await page.locator('#admin-create-plan-price').fill('429.75');
  await page.locator('#admin-create-plan-trialDays').fill('21');
  await page.locator('#admin-create-plan-features').fill('reports');
  await page.locator('#admin-create-plan-limits').fill('aiRequests=250');
  await page.locator('#admin-create-plan-active').selectOption('true');
  await page.getByRole('button', { name: 'Create plan' }).click();

  const plan = page.getByRole('row', { name: /Browser annual plan/ });
  await expect.poll(async () => {
    if (await plan.isVisible()) return 'Plan listed';
    const errors = await page.getByRole('alert').allTextContents();
    const invalid = await page.locator('[aria-invalid="true"]').evaluateAll((fields) => fields.map((field) => field.id));
    return [...errors, ...invalid].join(' ');
  }).toBe('Plan listed');
  await expect(plan).toContainText(/annual/i);
  await expect(plan).toContainText('429.75');
  await expect(plan).toContainText('21');
  await expect(plan).toContainText(/aiRequests.*250/);
  await checkAccessibility(page);
  await page.screenshot({ path: info.outputPath('saas-plan.png') });
});
