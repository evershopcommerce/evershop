// Helpers for the bulk-action specs (09, 10).
//
// The legacy alert (components/common/modal/Alert.jsx) puts `aria-hidden` on
// its `role="dialog"` wrapper, so `getByRole` sees nothing in it: it is found
// with a CSS locator that also matches the UI kit's `alertdialog` (#1261),
// and its buttons by their text.
import { expect, type Locator, type Page } from '@playwright/test';
import { hydrated } from './customer';

export function gridUrl(path: string, params: Record<string, string>): string {
  return `${path}?${new URLSearchParams(params).toString()}`;
}

export function gridRow(page: Page, text: string): Locator {
  return page.getByRole('row').filter({ hasText: text });
}

export function rowCheckbox(page: Page, text: string): Locator {
  return gridRow(page, text).getByRole('checkbox');
}

export async function openGrid(
  page: Page,
  url: string,
  ...rows: string[]
): Promise<void> {
  await page.goto(url);
  for (const row of rows) await hydrated(rowCheckbox(page, row));
}

export async function selectRows(page: Page, ...rows: string[]): Promise<void> {
  for (const row of rows) {
    const box = rowCheckbox(page, row);
    await box.click();
    await expect(box).toHaveAttribute('aria-checked', 'true');
  }
}

/** The bulk-action bar. Comment and contact rows have buttons of the same names. */
export function bulkBar(page: Page): Locator {
  return page.locator('td[colspan="100"]');
}

export function bulkButton(page: Page, action: string): Locator {
  return bulkBar(page).getByRole('button', { name: action, exact: true });
}

/** The open confirmation: the legacy alert, or the UI kit's alertdialog. */
export function confirmation(page: Page): Locator {
  return page.locator('[role="dialog"], [role="alertdialog"]').last();
}

export function confirmationButton(page: Page, text: string): Locator {
  return confirmation(page)
    .locator('button')
    .filter({ hasText: new RegExp(`^\\s*${text}\\s*$`) });
}

/**
 * Run a bulk action that asks first: click `action` in the grid's action bar,
 * check the confirmation's heading, press `confirm` in it, wait for the page
 * to reload itself (the alert spins until then), then reload it once more so
 * the check reads a fresh page.
 */
export async function confirmBulkAction(
  page: Page,
  action: string,
  { confirm = action, heading }: { confirm?: string; heading: RegExp }
): Promise<void> {
  await bulkButton(page, action).click();
  await expect(confirmation(page)).toBeVisible();
  await expect(confirmation(page)).toContainText(heading);
  const reloaded = page.waitForEvent('load');
  await confirmationButton(page, confirm).click();
  await reloaded;
  await page.reload();
}

/**
 * Run a bulk action that does not ask (Approve, Mark read...): click it, wait
 * for the page to reload itself, then reload it once more.
 */
export async function directBulkAction(
  page: Page,
  action: string
): Promise<void> {
  const reloaded = page.waitForEvent('load');
  await bulkButton(page, action).click();
  await reloaded;
  await page.reload();
}
