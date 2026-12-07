import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { authenticatorCode, submitPassword, restaurantOwner, csrf } from './fixture.js';
test.setTimeout(600000);
const adminEmail = process.env.UI_STD_ADMIN_EMAIL ?? 'admin@foundation.example.test';
const targetEmail = process.env.UI_STD_TARGET_EMAIL ?? adminEmail;
const widths = [320, 390, 768, 1024, 1440, 1920];
async function audit(page, info, name, { axe = true } = {}) {
    await expect(page.locator('body')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
    expect.soft(overflow.scroll, `${name} page overflow at ${overflow.width}`).toBeLessThanOrEqual(overflow.width + 1);
    if (axe) {
        const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
        expect.soft(results.violations, `${name} axe`).toEqual([]);
    }
    await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
    if ([390, 1440].includes(page.viewportSize().width))
        await page.screenshot({ path: info.outputPath(`${name}-viewport.png`) });
}
async function matrix(page, info, name) {
    for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        await audit(page, info, `${name}-${width}`);
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await audit(page, info, `${name}-landscape`);
}
for (const [app, path] of [['admin', '/global-admin/'], ['portal', '/portal/'], ['customer', '/']]) {
    test(`${app} anonymous and shared real component gallery`, async ({ page }, info) => {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await matrix(page, info, `${app}-anonymous`);
        await page.goto(`${path}?design-system`);
        if (process.env.UI_STD_GALLERY !== '1') {
            await expect(page.getByRole('heading', { name: 'EasyMenu component gallery' })).toHaveCount(0);
            await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
            return;
        }
        await expect(page.getByRole('heading', { name: 'EasyMenu component gallery' })).toBeVisible();
        await matrix(page, info, `${app}-gallery`);
        const required = page.getByRole('textbox', { name: 'Name', exact: true });
        await page.getByRole('button', { name: 'Validate form', exact: true }).click();
        await expect(required).toBeFocused();
        expect(await required.evaluate(input => input.validity.valueMissing)).toBe(true);
        await required.fill('Responsive validation മലയാളം हिन्दी');
        expect(await required.evaluate(input => input.validity.valid)).toBe(true);
        const smallTargets = await page.locator('button, input:not([type=checkbox]), select, a.action').evaluateAll(controls => controls.filter(control => control.getClientRects().length && control.getBoundingClientRect().height < 44).map(control => control.textContent || control.id));
        expect(smallTargets).toEqual([]);
        const trigger = page.getByRole('button', { name: 'Open confirmation' });
        await trigger.focus();
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog', { name: 'Review changes' });
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Tab');
        expect(await page.evaluate(() => document.querySelector('dialog').contains(document.activeElement))).toBe(true);
        await page.keyboard.press('Shift+Tab');
        expect(await page.evaluate(() => document.querySelector('dialog').contains(document.activeElement))).toBe(true);
        await page.keyboard.press('Escape');
        await expect(dialog).not.toBeVisible();
        await expect(trigger).toBeFocused();
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await trigger.focus();
        expect(await trigger.evaluate(e => getComputedStyle(e).outlineStyle)).not.toBe('none');
    });
}
test('Identity password and authenticator verified HTTPS presentation', async ({ page }, info) => {
    await page.goto('/global-admin/');
    await page.getByRole('link', { name: 'Sign in', exact: true }).click();
    await expect(page.getByLabel('Password')).toBeVisible();
    await matrix(page, info, 'identity-password');
    await page.getByLabel('Email address').fill(adminEmail);
    await page.getByLabel('Password').fill(process.env.FOUNDATION_BROWSER_PASSWORD);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByLabel('Authenticator code')).toBeVisible();
    await matrix(page, info, 'identity-mfa');
    await page.getByLabel('Authenticator code').fill(authenticatorCode(process.env.FOUNDATION_BROWSER_TOTP));
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('navigation', { name: 'SaaS administration sections' })).toBeVisible();
});
test('Global Admin complete navigation and permission dialog responsive checks', async ({ page }, info) => {
    await page.goto('/global-admin/');
    await page.getByRole('link', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('Email address').fill(adminEmail);
    await page.getByLabel('Password').fill(process.env.FOUNDATION_BROWSER_PASSWORD);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Authenticator code').fill(authenticatorCode(process.env.FOUNDATION_BROWSER_TOTP));
    await page.getByRole('button', { name: 'Continue' }).click();
    const nav = page.getByRole('navigation', { name: 'SaaS administration sections' });
    await expect(nav).toBeVisible();
    const labels = await nav.getByRole('button').allTextContents();
    for (const label of labels) {
        await nav.getByRole('button', { name: label, exact: true }).click();
        await expect(page.getByText('Loading administrators…', { exact: true })).not.toBeVisible();
        await matrix(page, info, `admin-${label.trim().replace(/\W+/g, '-')}`);
    }
    await nav.getByRole('button', { name: 'Audit and permissions', exact: true }).click();
    await page.getByLabel('Search administrators by name, email or ID').fill(targetEmail);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('button', { name: /^Manage / }).filter({ visible: true }).first().click();
    const trigger = page.getByRole('button', { name: /Select permissions ·/ });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Select permissions' });
    await expect(dialog).toBeVisible();
    await matrix(page, info, 'admin-permission-dialog');
    const filter = page.getByLabel('Search permissions');
    await filter.fill('saas.tenants.read');
    const choice = page.getByRole('checkbox', { name: 'saas.tenants.read', exact: true });
    await choice.setChecked(!(await choice.isChecked()));
    await filter.fill('missing-permission');
    await filter.fill('saas.tenants.read');
    await expect(choice).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(trigger).toBeFocused();
    await page.getByRole('button', { name: 'Reset changes', exact: true }).click();
});
test('Portal owner workspace and management navigation', async ({ page }, info) => {
    const tid = await restaurantOwner(page, `ui-std-${Date.now()}@example.invalid`, 'UI standardization QA long restaurant name');
    const branch = await page.request.post(`/api/v1/saas/owner/tenants/${tid}/branches`, { headers: await csrf(page.request), data: { name: 'QA long branch identifier for responsive verification' } });
    expect(branch.ok()).toBe(true);
    await page.reload();
    const nav = page.getByRole('navigation', { name: 'Owner workspace' });
    await expect(nav).toBeVisible();
    for (const label of await nav.getByRole('button').allTextContents()) {
        await nav.getByRole('button', { name: label, exact: true }).click();
        await matrix(page, info, `portal-${label.trim().replace(/\W+/g, '-')}`);
    }
    const management = page.getByRole('navigation', { name: 'Restaurant management' });
    for (const label of await management.getByRole('button').allTextContents()) {
        await management.getByRole('button', { name: label, exact: true }).click();
        await matrix(page, info, `portal-management-${label.trim().replace(/\W+/g, '-')}`);
    }
    const menus = page.getByRole('navigation', { name: 'Menu catalog sections' });
    for (const label of await menus.getByRole('button').allTextContents()) {
        await menus.getByRole('button', { name: label, exact: true }).click();
        await matrix(page, info, `portal-menu-${label.trim().replace(/\W+/g, '-')}`);
    }
});
test('Completed menu editing and actual anonymous guest catalog', async ({ page }, info) => {
    const tid = await restaurantOwner(page, `ui-std-menu-${Date.now()}@example.invalid`, 'Menu visual fixture');
    const branch = await page.request.post(`/api/v1/saas/owner/tenants/${tid}/branches`, { headers: await csrf(page.request), data: { name: 'Visual QA branch' } });
    expect(branch.ok()).toBe(true);
    const { id: bid } = await branch.json();
    await page.reload();
    await page.getByRole('button', { name: 'Menu catalog', exact: true }).click();
    await page.getByRole('button', { name: 'Add category', exact: true }).click();
    await page.getByLabel('Category name').fill('Long seasonal specials with clear category labels');
    await matrix(page, info, 'portal-category-editor');
    await page.getByRole('button', { name: 'Save category', exact: true }).click();
    await page.getByRole('button', { name: 'Add item', exact: true }).click();
    await page.getByLabel('Item name').fill('Market rice with seasonal vegetables');
    await page.getByLabel('Category', { exact: true }).selectOption({ label: 'Long seasonal specials with clear category labels' });
    await page.getByLabel('Price (INR)', { exact: true }).fill('120');
    await page.getByLabel('Preparation time (minutes)', { exact: true }).fill('15');
    await page.getByLabel('Description', { exact: true }).fill('Seasonal vegetable rice with a clearly declared allergen.');
    await page.getByLabel('Image URLs', { exact: true }).fill('https://images.example.invalid/qa-rice.svg');
    await page.getByLabel('Diet labels', { exact: true }).fill('Vegetarian');
    await page.getByRole('checkbox', { name: 'Allergen information is known' }).check();
    await page.getByLabel('Allergens', { exact: true }).fill('Milk');
    await page.getByLabel('Offer type', { exact: true }).selectOption('percentage');
    await page.getByLabel('Discount value', { exact: true }).fill('10');
    await page.getByLabel('Offer starts (UTC)', { exact: true }).fill(new Date(Date.now() - 86400000).toISOString().slice(0, -1));
    await page.getByLabel('Offer ends (UTC)', { exact: true }).fill(new Date(Date.now() + 86400000).toISOString().slice(0, -1));
    await matrix(page, info, 'portal-item-editor');
    await page.getByRole('button', { name: 'Save item', exact: true }).click();
    await page.getByRole('button', { name: 'Branch menus', exact: true }).click();
    await page.getByLabel('Branch', { exact: true }).selectOption({ label: 'Visual QA branch' });
    await page.getByRole('button', { name: 'Edit overrides for Market rice with seasonal vegetables' }).click();
    await matrix(page, info, 'portal-branch-menu');
    await page.getByLabel('Branch price (INR)', { exact: true }).fill('145');
    await page.getByRole('button', { name: 'Save overrides', exact: true }).click();
    const context = await page.context().browser().newContext();
    const guest = await context.newPage();
    await guest.route('https://images.example.invalid/qa-rice.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#f2f3f3"/><circle cx="400" cy="300" r="200" fill="#ffffff"/></svg>' }));
    await guest.goto(`${new URL(page.url()).origin}/?tenantId=${tid}&branchId=${bid}`);
    await expect(guest.getByText('Market rice with seasonal vegetables', { exact: true }).first()).toBeVisible();
    await expect(guest.getByText(/Milk/)).toBeVisible();
    await expect(guest.getByText(/Vegetarian/)).toBeVisible();
    await expect(guest.getByRole('img').first()).toBeVisible();
    await expect.poll(() => guest.getByRole('img').first().evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
    await matrix(guest, info, 'guest-populated-catalog');
    await context.close();
});
