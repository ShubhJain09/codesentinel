import { expect, test, type Page } from '@playwright/test';
import axeCore from 'axe-core';

const finding = '/app/scans/scan-0003/findings/h6tj9j';
const title = 'Unsafe DOM insertion';

test.beforeEach(async({page})=>{
  await page.goto('/app/sample');
  await expect(page).toHaveURL(/\/app$/);
});

async function openFinding(page: Page, suffix = '') {
  await page.goto(finding + suffix);
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
}

async function accessibility(page: Page) {
  await page.addScriptTag({ content: axeCore.source });
  const violations = await page.evaluate(async () => {
    const result = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'] });
    return result.violations.map(violation => ({ id: violation.id, nodes: violation.nodes.map(node => node.target) }));
  });
  expect(violations).toEqual([]);
}

test('shell dimensions, current navigation, sidebar and browser history', async ({ page }) => {
  await openFinding(page);
  const primary = page.getByRole('navigation', { name: 'Primary', exact: true });
  const sidebar = page.locator('.cs-sidebar');
  await expect(primary.getByRole('link', { name: 'Findings' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.cs-header')).toHaveCSS('height', '60px');
  await expect(sidebar).toHaveCSS('width', '224px');
  await expect(page.locator('.cs-case-list')).toHaveCSS('width', '372px');
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await expect(sidebar).toHaveCSS('width', '64px');
  await page.keyboard.press('[');
  await expect(sidebar).toHaveCSS('width', '224px');
  await primary.getByRole('link', { name: 'Pull requests' }).click();
  await expect(page.getByRole('heading', { name: 'Pull requests', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Footer' })).toBeAttached();
  await page.goBack();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Footer' })).toHaveCount(0);
  await sidebar.getByRole('link', { name: /^demo-auth-service/ }).click();
  await expect(page).toHaveURL(/\/app\/repositories\/demo-auth-service$/);
});

test('menus use keyboard focus and recent scan records', async ({ page }) => {
  await openFinding(page);
  const workspace = page.getByRole('button', { name: 'Switch workspace' });
  await workspace.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio', { name: /Sample workspace/ })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(workspace).toBeFocused();

  const bell = page.getByRole('button', { name: 'Notifications' });
  await bell.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: /scan-0003.*demo-auth-service/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bell).toBeFocused();

  const account = page.getByRole('button', { name: 'Account menu' });
  await account.click();
  await page.getByRole('menuitem', { name: 'Appearance' }).click();
  await expect(page).toHaveURL(/\/app\/settings#settings-appearance$/);
  await expect(page.getByRole('radio', { name: 'Light' })).toBeDisabled();
  expect(await page.evaluate(() => localStorage.getItem('codesentinel.highlight.theme'))).toBeNull();
});

test('skip link and command search work by keyboard', async ({ page }) => {
  await openFinding(page);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to workspace content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#workspace-main')).toBeFocused();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const search = palette.getByRole('searchbox');
  await expect(search).toBeFocused();
  await search.fill('CS-003');
  await page.keyboard.press('ArrowDown');
  await expect(palette.getByRole('link', { name: /CS-003.*Unsafe DOM insertion/ })).toBeFocused();
  await page.keyboard.press('Escape');
  const trigger = page.getByRole('button', { name: 'Search or jump to' });
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Control+k');
  await search.fill('New scan');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/app\/new-scan$/);
});

test('finding search, severity, review group and selection', async ({ page }) => {
  await openFinding(page);
  const list = page.getByRole('complementary', { name: 'Findings', exact: true });
  await expect(list.getByRole('status')).toHaveText('5 shown');
  await list.getByRole('button', { name: 'High', exact: true }).click();
  await expect(list.getByRole('status')).toHaveText('2 shown');
  await list.getByRole('button', { name: 'All severities', exact: true }).click();
  await list.getByRole('searchbox').fill('profile.js');
  await expect(list.getByRole('status')).toHaveText('1 shown');
  await expect(list.getByRole('link', { name: /Unsafe DOM insertion/ })).toHaveAttribute('aria-current', 'page');
  await list.getByRole('button', { name: 'Decided 0' }).click();
  await expect(list.getByText('No findings match these filters.')).toBeVisible();
  await list.getByRole('button', { name: 'All 1', exact: true }).click();
  await list.getByRole('searchbox').fill('CS-004');
  await list.getByRole('link', { name: /SQL built by string concatenation/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'SQL built by string concatenation' })).toBeVisible();
});

test('evidence, keyboard tab switching, deep links and tool entry points', async ({ page }) => {
  await openFinding(page);
  const evidence = page.getByRole('region', { name: 'Scrollable source evidence' });
  const flag = evidence.locator('[data-flagged="true"]');
  await expect(flag).toContainText('innerHTML = profile.bio');
  await expect(evidence.locator('[data-kind="del"]')).toHaveCount(0);
  const evidenceTab = page.getByRole('tab', { name: 'Evidence', exact: true });
  await evidenceTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/\?tab=diff$/);
  const diff = page.getByRole('region', { name: 'Scrollable file diff' });
  await expect(diff.locator('.cs-hunk')).toBeVisible();
  await expect(diff).toContainText("root.innerHTML = '';");
  await expect(diff.locator('[data-flagged="true"]')).toContainText('profile.bio');
  await openFinding(page, '?tab=scan');
  for (const label of ['Execution', 'Outcome', 'Coverage', 'Review']) await expect(page.getByText(label, { exact: true })).toBeVisible();
  await expect(page.getByText('Completed', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Investigate with Detective' }).click();
  await expect(page.getByRole('textbox', { name: 'Ask Code Detective' })).toBeVisible();
  await page.getByRole('link', { name: 'Return to finding' }).click();
  await page.getByRole('link', { name: 'Open in Studio' }).click();
  await expect(page.getByRole('textbox', { name: 'Edit src/client/profile.js' })).toBeVisible();
  await page.getByRole('link', { name: 'Return to finding' }).click();
  await expect(flag).toBeVisible();
});

test('accepted risk enforces 8–1,000 code points and persists activity', async ({ page }) => {
  await openFinding(page);
  const decision = page.getByRole('form', { name: 'Review decision' });
  const save = decision.getByRole('button', { name: 'Save decision' });
  await expect(save).toBeDisabled();
  await decision.getByRole('radio', { name: 'Open', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(decision.getByRole('radio', { name: 'In review' })).toBeChecked();
  await decision.getByRole('textbox').fill('Reviewing with the team');
  await save.click();
  await expect(decision.getByRole('status')).toHaveText('Decision saved in this browser.');
  await decision.getByText('Accepted risk', { exact: true }).click();
  const rationale = decision.getByRole('textbox', { name: /accepted risk rationale/i });
  await rationale.fill('🙂'.repeat(7));
  await save.click();
  await expect(rationale).toHaveAttribute('aria-invalid', 'true');
  await expect(rationale).toBeFocused();
  await expect(decision.getByRole('status')).toContainText('at least 8 characters');
  await expect(page.locator('.cs-case-meta')).toContainText('In review');
  await rationale.fill('x'.repeat(1001));
  await save.click();
  await expect(decision.getByRole('status')).toContainText('1,000 characters or fewer');
  await rationale.fill('  Approved  ');
  await save.click();
  await expect(page.locator('.cs-case-meta')).toContainText('Accepted risk');
  await openFinding(page, '?tab=history');
  await expect(page.getByRole('tab', { name: 'Activity · 3' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('list', { name: 'Finding activity' })).toContainText('Approved');
  await expect(page.getByRole('list', { name: 'Finding activity' })).toContainText('Reviewing with the team');
  await expect(decision.getByRole('radio', { name: 'Accepted risk' })).toBeChecked();
});

test('clipboard copies projected evidence and never the complete secret', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openFinding(page);
  await page.getByRole('complementary', { name: 'Findings', exact: true }).getByRole('link', { name: /Hardcoded secret-like value/ }).click();
  await expect(page.locator('.cs-code-line[data-flagged="true"]')).toContainText('••••••');
  await page.getByRole('button', { name: 'Copy flagged line', exact: true }).click();
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  const displayed = await page.locator('.cs-code-line[data-flagged="true"] code').innerText();
  expect(clipboard).toContain('••••••');
  expect(displayed).toContain(clipboard.trim());
  await page.getByRole('button', { name: 'Copy link', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Link copied.' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
});

test('report, queue return focus, and prior decisions are shared across routes', async ({ page }) => {
  await page.goto('/app/findings?q=profile');
  const row = page.getByRole('link', { name: title, exact: true });
  await row.click();
  await page.getByRole('tab', { name: 'Scan context' }).click();
  await page.getByRole('link', { name: 'Back to findings' }).click();
  await expect(page).toHaveURL(/\/app\/findings\?q=profile$/);
  await expect(row).toBeFocused();

  await page.goto('/app/repositories/demo-auth-service/pulls/12?finding=h6tj9j');
  const review = page.locator('.ws-pull-review');
  await review.getByRole('radio', { name: /Resolved/ }).check();
  await review.getByRole('button', { name: 'Update decision' }).click();
  await openFinding(page);
  await expect(page.locator('.cs-case-meta')).toContainText('Resolved');
  await page.goto('/app/scans/scan-0003');
  await expect(page.getByText(/1 of 5 reviewed/)).toBeVisible();
  await page.goto('/app/scans/scan-0002');
  await expect(page.getByText('No configured rule matched the checked scope')).toBeVisible();
  await page.goto('/app/scans/scan-0001');
  await expect(page.getByText('The scan stopped before its rules ran')).toBeVisible();
  await page.goto('/app/scans/scan-missing/findings/unknown');
  await expect(page.getByRole('heading', { name: 'Finding unavailable' })).toBeVisible();
});

test('a new local scan links to its report and reviewable findings', async ({ page }) => {
  await page.goto('/app/new-scan?repo=demo-auth-service&pr=12');
  await page.getByRole('button', { name: 'Run scan', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/scans\/scan-0004$/);
  await page.getByRole('tab', { name: /^Findings/ }).click();
  await page.getByRole('link', { name: title, exact: true }).click();
  await expect(page).toHaveURL(/\/app\/scans\/scan-0004\/findings\/h6tj9j$/);
  const decision = page.getByRole('form', { name: 'Review decision' });
  await decision.getByText('Resolved', { exact: true }).click();
  await decision.getByRole('button', { name: 'Save decision' }).click();
  await expect(page.locator('.cs-case-meta')).toContainText('Resolved');
  await page.goBack();
  await page.getByRole('tab', { name: 'Summary', exact: true }).click();
  await expect(page.getByText(/1 of 5 reviewed/)).toBeVisible();
});

for (const width of [1920, 1440, 1280, 1024, 768, 390, 320]) {
  test(`finding is contained and evidence clears the decision bar at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width <= 390 ? 844 : 900 });
    const problems: string[] = [];
    page.on('pageerror', error => problems.push(error.message));
    page.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') problems.push(message.text()); });
    await openFinding(page);
    const evidence = page.getByRole('region', { name: 'Scrollable source evidence' });
    const flagged = evidence.locator('[data-flagged="true"]');
    await flagged.scrollIntoViewIfNeeded();
    const flagBox = await flagged.boundingBox();
    const dockBox = await page.getByRole('form', { name: 'Review decision' }).boundingBox();
    expect(flagBox!.y + flagBox!.height).toBeLessThanOrEqual(dockBox!.y + 1);
    const overflow = await page.evaluate(() => {
      const nodes = [document.documentElement, ...document.querySelectorAll('.cs-header, .cs-main, .cs-case-scroll, .cs-decision')];
      return nodes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className || el.tagName);
    });
    expect(overflow).toEqual([]);
    await page.getByRole('heading', { name: 'Suggested correction' }).evaluate(node => node.scrollIntoView({ block: 'center' }));
    expect((await page.locator('.cs-header').boundingBox())!.y).toBe(0);
    expect((await page.getByRole('form', { name: 'Review decision' }).boundingBox())!.y).toBe(dockBox!.y);
    if (width <= 768) {
      const codeOverflows = () => evidence.evaluate(el => el.scrollWidth > el.clientWidth);
      expect(await codeOverflows()).toBe(true);
      await page.getByRole('button', { name: 'Wrap lines' }).click();
      expect(await codeOverflows()).toBe(false);
    }
    expect(problems).toEqual([]);
  });
}

test('mobile drawer closes on Escape and on navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFinding(page);
  const trigger = page.getByRole('button', { name: 'Open workspace menu' });
  const drawer = page.getByRole('dialog', { name: 'Workspace navigation' });
  await trigger.click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await drawer.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Repositories', exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page).toHaveURL(/\/app\/repositories$/);
});

test('Chromium axe checks for finding, palette, menus and mobile drawer', async ({ page }) => {
  await openFinding(page);
  await accessibility(page);
  await page.getByRole('button', { name: 'Search or jump to' }).click();
  await accessibility(page);
  await page.keyboard.press('Escape');
  for (const menu of ['Account menu', 'Switch workspace', 'Notifications']) {
    await page.getByRole('button', { name: menu }).click();
    await accessibility(page);
    await page.keyboard.press('Escape');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await accessibility(page);
  await page.getByRole('button', { name: 'Open workspace menu' }).click();
  await accessibility(page);
});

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
