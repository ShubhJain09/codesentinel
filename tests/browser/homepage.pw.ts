import { expect, test } from '@playwright/test';

const finding = '/app/scans/scan-0003/findings/h6tj9j';

for (const width of [1440, 390]) {
  test(`locked homepage renders the original character at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const problems: string[] = [];
    const workspaceAssets: string[] = [];
    page.on('pageerror', error => problems.push(error.message));
    page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
    page.on('request', request => { if (/geist-|jetbrains-mono-|detective-inspect-/.test(request.url())) workspaceAssets.push(request.url()); });
    await page.goto('/');
    await expect(page.locator('.case-character[data-character="ready"] canvas')).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator(`a[href="${finding}"]`).first()).toBeAttached();
    expect(workspaceAssets).toEqual([]);
    expect(problems).toEqual([]);
  });
}
