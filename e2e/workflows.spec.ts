import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const password = process.env.DEMO_PASSWORD;
test.beforeAll(() => { if (!password) throw new Error('Set DEMO_PASSWORD to the password used by the seed script.'); });

async function login(page: Page, role: string) {
  await page.goto('/');
  await page.getByLabel('Work email').fill(role + '@resolvedesk.test');
  await page.getByLabel('Password').fill(password!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('overview');
}

test('employee creates a request, engineer resolves it, and employee receives the update', async ({ page, browser }) => {
  const realtimeOrigin = process.env.NEXT_PUBLIC_REALTIME_ORIGIN;
  const handshake = realtimeOrigin && page.waitForEvent('websocket', { predicate: socket =>
    new URL(socket.url()).host === new URL(realtimeOrigin).host && socket.url().includes('/socket.io'),
  });
  await login(page, 'employee');
  if (handshake) await handshake;
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByText('Users')).toHaveCount(0);
  await page.getByRole('button', { name: 'New ticket' }).click();
  const summary = 'Browser workflow ' + randomUUID().slice(0, 8);
  await page.getByLabel('Summary').fill(summary);
  await page.getByLabel('Description', { exact: true }).fill('Printer queue does not release pending documents.');
  await page.getByRole('button', { name: 'Create ticket' }).click();
  await expect(page.getByRole('heading', { name: summary })).toBeVisible();
  await page.getByLabel('Upload attachment').setInputFiles({ name: 'queue.txt', mimeType: 'text/plain', buffer: Buffer.from('Queue ID 123') });
  await expect(page.getByRole('link', { name: /queue\.txt/ })).toBeVisible();

  const context = await browser.newContext();
  try {
    const engineer = await context.newPage();
    await login(engineer, 'engineer');
    await engineer.goto(page.url());
    await engineer.getByRole('button', { name: 'Manage ticket' }).click();
    await engineer.getByLabel('Assignee').selectOption({ label: 'Jordan Lee' });
    await engineer.getByLabel('Status', { exact: true }).selectOption('resolved');
    await engineer.getByLabel('Resolution summary').fill('Cleared the stuck queue and confirmed test pages print.');
    await engineer.getByRole('button', { name: 'Save changes' }).click();
    await expect(engineer.getByText('Ticket updated', { exact: true })).toBeVisible();
    await engineer.getByLabel('Reply', { exact: true }).fill('Private engineering note');
    await engineer.getByLabel('Internal note').check();
    await engineer.getByRole('button', { name: 'Post reply' }).click();
    await expect(engineer.getByText('Private engineering note')).toBeVisible();
    await expect(page.getByText('Cleared the stuck queue and confirmed test pages print.')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Private engineering note')).toHaveCount(0);
    await page.getByRole('button', { name: /Notifications \(\d+ unread\)/ }).click();
    const id = new URL(page.url()).hash.split('/').at(-1)!;
    const notification = page.getByRole('dialog').getByRole('button').filter({ hasText: 'Ticket assignment changed' });
    await expect(notification.filter({ hasText: 'RD-' + id.padStart(4, '0') })).toBeVisible();
  } finally { await context.close(); }
});

test('administrator uses analytics, knowledge, settings and audit navigation', async ({ page }) => {
  await login(page, 'admin');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'Analytics' }).click();
  await expect(page.getByRole('heading', { name: 'Engineer performance' })).toBeVisible();
  await page.getByLabel('Reporting period').selectOption('30');
  await expect(page.getByText('Last 30 days', { exact: true }).last()).toBeVisible();
  await nav.getByRole('link', { name: 'Knowledge base' }).click();
  await page.getByRole('searchbox', { name: 'Search articles' }).fill('company VPN');
  await page.getByRole('button', { name: /Reconnect to the company VPN/ }).click();
  await expect(page.getByRole('heading', { name: 'Reconnect to the company VPN' })).toBeVisible();
  await nav.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByLabel('Workspace name')).toHaveValue('ResolveDesk');
  await nav.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
  await page.getByRole('button', { name: 'Toggle colour theme' }).click();
  await expect(page.locator('html')).toHaveClass('dark');
  await page.getByRole('button', { name: 'Open account' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('employee can navigate and search the ticket queue on a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'employee');
  const menu = page.getByRole('button', { name: 'Open navigation' });
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Tickets' }).click();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('heading', { name: 'Tickets', exact: true })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search tickets' }).fill('no matching ticket ' + randomUUID());
  await expect(page.getByText('No tickets found')).toBeVisible();
  expect(await page.locator('body').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390);
});
