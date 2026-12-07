import { createHmac, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

export async function checkAccessibility(page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

// The identity endpoint permits 30 requests per IP/minute. Retry only an explicit
// rejection; never retry invalid credentials, unexpected responses, or UI failures.
async function waitForIdentityBudget(response) {
  const retryAfter = response.headers()['retry-after'];
  const seconds = retryAfter === undefined ? 60 : Number(retryAfter);
  const milliseconds = Number.isFinite(seconds)
    ? Math.max(1000, Math.ceil(seconds * 1000))
    : Math.max(1000, Date.parse(retryAfter) - Date.now());
  expect(milliseconds, 'Identity Retry-After must fit the one-minute test budget').toBeLessThanOrEqual(60_000);
  expect(Number.isFinite(milliseconds), 'Identity Retry-After must be valid').toBe(true);
  // Account for this explicit server-imposed wait in otherwise short tests.
  test.info().setTimeout(test.info().timeout + milliseconds);
  console.info(`Identity returned HTTP 429; waiting ${milliseconds}ms before one fresh-form retry.`);
  await new Promise(resolve => setTimeout(resolve, milliseconds));
}

// Chromium can reject navigation to a bodyless 429 response. Capture the actual
// HTTP response so only that rejection qualifies for the bounded retry.
async function identityNavigation(page, navigate) {
  let response;
  const capture = candidate => {
    if (candidate.request().isNavigationRequest() && candidate.frame() === page.mainFrame()) response = candidate;
  };
  page.on('response', capture);
  try {
    return await navigate();
  } catch (error) {
    if (response?.status() === 429) return response;
    throw error;
  } finally {
    page.off('response', capture);
  }
}

function expectIdentityResponse(response) {
  expect(response, 'Identity navigation must return an HTTP response').not.toBeNull();
  expect(response.status(), 'Unexpected identity HTTP response').toBe(200);
}

export async function openSignIn(page) {
  const link = page.getByRole('link', { name: 'Sign in', exact: true });
  await expect(link).toBeVisible();
  const url = new URL(await link.getAttribute('href'), page.url()).href;
  let response = await identityNavigation(page, () => page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15_000 }));
  if (response?.status() === 429) {
    await waitForIdentityBudget(response);
    response = await identityNavigation(page, () => page.goto(response.url(), { waitUntil: 'domcontentloaded', timeout: 15_000 }));
  }
  expectIdentityResponse(response);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
}

export async function submitIdentityForm(page, fill) {
  const formUrl = page.url();
  for (let attempt = 0; attempt < 2; attempt++) {
    await fill();
    const response = await identityNavigation(page, async () => {
      const [navigation] = await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15_000 }),
        page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 15_000 }),
      ]);
      return navigation;
    });
    if (response?.status() === 429 && attempt === 0) {
      await waitForIdentityBudget(response);
      // A GET obtains a fresh antiforgery token. The callback regenerates TOTP.
      expectIdentityResponse(await identityNavigation(page, () => page.goto(formUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 })));
      continue;
    }
    expectIdentityResponse(response);
    return;
  }
}

export async function submitPassword(page, email) {
  await openSignIn(page);
  await submitIdentityForm(page, async () => {
    await page.getByLabel('Email address').fill(email, { timeout: 15_000 });
    await page.getByLabel('Password').fill(process.env.FOUNDATION_BROWSER_PASSWORD, { timeout: 15_000 });
  });
}

export async function submitAuthenticator(page) {
  await submitIdentityForm(page, async () => {
    await page.getByLabel('Authenticator code').fill(authenticatorCode(process.env.FOUNDATION_BROWSER_TOTP), { timeout: 15_000 });
  });
}

export function authenticatorCode(key) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const encoded = [...key].map((character) => alphabet.indexOf(character).toString(2).padStart(5, '0')).join('');
  const bytes = Buffer.from(encoded.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac('sha1', bytes).update(counter).digest();
  const offset = digest.at(-1) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export async function verificationCode(email, purpose = 'signup') {
  const directory = process.env.FOUNDATION_SAAS_BROWSER_MAIL;
  for (const file of await readdir(directory)) {
    if (!file.endsWith('.json')) continue;
    const message = JSON.parse(await readFile(join(directory, file), 'utf8'));
    if (message.email === email && message.purpose === purpose) return message.token;
  }
  return undefined;
}

export async function csrf(request) {
  const response = await request.get('/api/v1/session/csrf');
  expect(response.ok()).toBe(true);
  return { 'X-CSRF-TOKEN': (await response.json()).requestToken };
}

export async function restaurantOwner(page, email, restaurantName) {
  const request = page.request;
  const headers = await csrf(request);
  const signup = await request.post('/api/v1/saas/signup', {
    headers,
    data: { name: restaurantName, email, requestId: randomUUID() },
  });
  expect(signup.status()).toBe(204);

  let token;
  await expect.poll(async () => {
    token = await verificationCode(email);
    return Boolean(token);
  }).toBe(true);
  const verify = await request.post('/api/v1/saas/signup/verify', {
    headers,
    data: { token, displayName: 'Browser fixture owner', password: process.env.FOUNDATION_BROWSER_PASSWORD },
  });
  expect(verify.status()).toBe(204);

  await page.goto('/portal/');
  await submitPassword(page, email);
  await expect(page.getByRole('region', { name: 'Session' }).getByRole('status'))
    .toHaveText('Signed in as Browser fixture owner');
  const tenants = await request.get('/api/v1/saas/owner/tenants');
  expect(tenants.ok()).toBe(true);
  const { id: tenantId } = (await tenants.json()).items[0];
  return tenantId;
}
