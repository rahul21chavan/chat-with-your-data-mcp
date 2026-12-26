import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (err) => problems.push(err.message));
  page.on('console', (msg) => msg.type() === 'error' && problems.push(msg.text()));
  await page.goto('/');
  (page as any).problems = problems;
});
test.afterEach(({ page }) => expect((page as any).problems).toEqual([]));

const view = (page: import('@playwright/test').Page) => page.frameLocator('#frame iframe:not(.wait)');

test('shows a chart, its table and its SQL', async ({ page }) => {
  const chart = view(page);
  await expect(chart.getByRole('heading')).toHaveText('Units sold by product, June 2026');
  await expect(chart.locator('svg path')).toHaveCount(10);
  await chart.getByRole('button', { name: 'Table' }).click();
  await expect(chart.locator('tbody tr')).toHaveCount(10);
  await chart.getByRole('button', { name: 'SQL' }).click();
  await expect(chart.locator('pre')).toContainText('GROUP BY p.name');
});

test('selecting a bar tells the assistant, by mouse and by keyboard', async ({ page }) => {
  const chart = view(page);
  await chart.locator('.hit').first().click();
  await expect(page.locator('#told')).toContainText('product = Baseplate Compass');
  await page.keyboard.press('ArrowDown');
  await expect(chart.locator('.tip')).toContainText('Trail Runner Shoe');
  await page.keyboard.press('Enter');
  await expect(page.locator('#told')).toContainText('product = Trail Runner Shoe');
});

test('switches a trend to bars and hides a series', async ({ page }) => {
  await page.getByRole('button', { name: 'Are people moving from web to mobile?' }).click();
  const chart = view(page);
  await expect(chart.locator('svg path')).toHaveCount(3);
  await chart.getByRole('button', { name: 'Bars' }).click();
  await expect(chart.locator('svg path')).toHaveCount(18);
  await chart.getByRole('button', { name: 'Store', exact: true }).click();
  await expect(chart.locator('svg path')).toHaveCount(12);
});

test('refuses to delete, and runs edited SQL', async ({ page }) => {
  await page.getByRole('button', { name: 'Delete all the cancelled orders.' }).click();
  await expect(view(page).getByText('Only read-only queries are allowed')).toBeVisible();
  await page.getByText('Change the SQL and run it').click();
  await page.getByLabel('SQL').fill("SELECT '<img src=x onerror=alert(1)>' AS name, 5 AS n UNION ALL SELECT 'b', -3");
  await page.getByRole('button', { name: 'Run the SQL' }).click();
  await expect(view(page).locator('svg path')).toHaveCount(2);
  await expect(view(page).locator('img')).toHaveCount(0);
});

test('fits a small phone without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(view(page).locator('svg path').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
