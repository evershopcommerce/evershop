// R-BLK (catalog): bulk actions of the product, category, collection,
// attribute, customer, coupon and order grids. Each test ticks its own
// record, runs the action, confirms it and checks the grid after a reload.
//
// Safety net for #1261 (the legacy alert replaced by the UI kit's
// ConfirmDialog); the content grids are in 10. Marked `test.fail()`:
// R-BLK-08 and 09 (what the replacement must do) and R-BLK-07 (#1269).
//
// Records come from the REST API with unique names. Not serial.
// Logins: 1 of the 8 auth POSTs (R-BLK-05). API calls: about 45, under the
// 120 a minute limit.
import type { Page } from '@playwright/test';
import { allowed, expect, test } from '../support/test';
import { unique } from '../support/store';
import { KNOWN_BUGS } from '../support/knownBugs';
import { adminApi } from '../support/catalog';
import {
  checkoutWorld,
  placeCodOrder,
  withAdminApi
} from '../support/checkout';
import {
  bulkButton,
  confirmBulkAction,
  confirmation,
  confirmationButton,
  gridRow,
  gridUrl,
  openGrid,
  selectRows
} from '../support/grid';

/** A token without separators: the product keyword search is full-text. */
const token = () => unique('blk').replace(/[^a-z0-9]/gi, '');

/** A simple product that needs no shipping (no package on a fresh store). */
async function createProduct(
  page: Page,
  label: string
): Promise<{ name: string; sku: string; uuid: string }> {
  const tag = token();
  const name = `BLK ${label} ${tag}`;
  const sku = `BLK-${tag}`.toUpperCase();
  const created = await adminApi(page, 'POST', '/api/products', {
    name,
    sku,
    url_key: `blk-${label.toLowerCase()}-${tag}`,
    price: 12,
    qty: 5,
    weight: 1,
    manage_stock: 1,
    stock_availability: 1,
    status: 1,
    visibility: 1,
    group_id: 1,
    no_shipping_required: true,
    description: []
  });
  expect(created.uuid, `${name} was created`).toBeTruthy();
  return { name, sku, uuid: created.uuid };
}

const productGrid = (...skus: string[]) =>
  gridUrl('/admin/products', {
    'sku[operation]': 'in',
    'sku[value]': skus.join(',')
  });

test.describe('R-BLK catalog bulk actions', () => {
  test.describe(() => {
    // The Duplicate action opens /admin/products/new, which logs two known
    // bugs: the hydration error of its "+ New package" dialog, and (with
    // ?duplicate=) the description editor that cannot find its holder.
    test.use({
      allowedErrors: allowed(
        KNOWN_BUGS.nestedButtonHydration.message,
        KNOWN_BUGS.editorHolderMissing.message
      )
    });

    test('R-BLK-01 Products: Disable, Enable, Duplicate and Delete from the grid', async ({
      adminPage: page
    }) => {
      const product = await createProduct(page, 'Product');
      const grid = productGrid(product.sku);

      await test.step('Disable', async () => {
        await openGrid(page, grid, product.name);
        await selectRows(page, product.name);
        await confirmBulkAction(page, 'Disable', {
          heading: /Disable 1 products/
        });
        await expect(gridRow(page, product.name)).toContainText('Inactive');
      });

      await test.step('Enable', async () => {
        await openGrid(page, grid, product.name);
        await selectRows(page, product.name);
        await confirmBulkAction(page, 'Enable', {
          heading: /Enable 1 products/
        });
        await expect(gridRow(page, product.name)).toContainText('Active');
        await expect(gridRow(page, product.name)).not.toContainText('Inactive');
      });

      await test.step('Duplicate opens the new-product form for it', async () => {
        await openGrid(page, grid, product.name);
        await selectRows(page, product.name);
        await bulkButton(page, 'Duplicate').click();
        await page.waitForURL(
          (url) =>
            url.pathname === '/admin/products/new' &&
            url.searchParams.get('duplicate') === product.uuid
        );
      });

      await test.step('Delete', async () => {
        await openGrid(page, grid, product.name);
        await selectRows(page, product.name);
        await confirmBulkAction(page, 'Delete', {
          heading: /Delete 1 products/
        });
        await expect(gridRow(page, product.name)).toHaveCount(0);
        await expect(
          page.getByText('There is no product to display')
        ).toBeVisible();
      });
    });
  });

  test('R-BLK-02 Categories: Delete a category without children', async ({
    adminPage: page
  }) => {
    const tag = token();
    const name = `BLK Category ${tag}`;
    await adminApi(page, 'POST', '/api/categories', {
      name,
      url_key: `blk-category-${tag}`,
      status: 1,
      include_in_nav: 0,
      description: []
    });
    await openGrid(
      page,
      gridUrl('/admin/categories', {
        'name[operation]': 'like',
        'name[value]': tag
      }),
      name
    );
    await selectRows(page, name);
    await confirmBulkAction(page, 'Delete', {
      heading: /Delete 1 categories/
    });
    await expect(gridRow(page, name)).toHaveCount(0);
  });

  test('R-BLK-03 Collections: Delete', async ({ adminPage: page }) => {
    const tag = token();
    const name = `BLK Collection ${tag}`;
    const code = `blk_${tag}`;
    await adminApi(page, 'POST', '/api/collections', {
      name,
      code,
      description: []
    });
    // By name, as the grid's own search box does: its `code` filter compares
    // `code = '%value%'` for `eq`, so `?code=` never matches a row.
    await openGrid(
      page,
      gridUrl('/admin/collections', {
        'name[operation]': 'like',
        'name[value]': tag
      }),
      name
    );
    await selectRows(page, name);
    await confirmBulkAction(page, 'Delete', {
      heading: /Delete 1 collections/
    });
    await expect(gridRow(page, name)).toHaveCount(0);
  });

  test('R-BLK-04 Attributes: Delete (each answer checked with allSettled)', async ({
    adminPage: page
  }) => {
    const tag = token();
    const name = `BLK Attribute ${tag}`;
    const code = `blk_${tag}`;
    await adminApi(page, 'POST', '/api/attributes', {
      attribute_name: name,
      attribute_code: code,
      type: 'text',
      is_required: 0,
      display_on_frontend: 0,
      is_filterable: 0,
      sort_order: 0,
      groups: [1]
    });
    await openGrid(page, gridUrl('/admin/attributes', { code }), name);
    await selectRows(page, name);
    await confirmBulkAction(page, 'Delete', {
      heading: /Delete 1 attributes/
    });
    await expect(gridRow(page, name)).toHaveCount(0);
  });

  test('R-BLK-05 Customers: Disable and Enable', async ({
    adminPage: page
  }) => {
    const tag = token();
    const email = `${tag}@release-check.test`;
    // POST /api/customers is one of the 8 rate-limited auth POSTs.
    await adminApi(page, 'POST', '/api/customers', {
      email,
      full_name: `BLK Customer ${tag}`,
      password: `Blk-${tag}-Pass1!`,
      status: 1
    });
    const grid = gridUrl('/admin/customers', { keyword: email });

    await test.step('Disable', async () => {
      await openGrid(page, grid, email);
      await selectRows(page, email);
      await confirmBulkAction(page, 'Disable', {
        heading: /Disable 1 customers/
      });
      await expect(gridRow(page, email)).toContainText('Inactive');
    });

    await test.step('Enable', async () => {
      await openGrid(page, grid, email);
      await selectRows(page, email);
      await confirmBulkAction(page, 'Enable', {
        heading: /Enable 1 customers/
      });
      await expect(gridRow(page, email)).toContainText('Active');
      await expect(gridRow(page, email)).not.toContainText('Inactive');
    });
  });

  test('R-BLK-06 Coupons: Disable, Enable and Delete', async ({
    adminPage: page
  }) => {
    const code = token().toUpperCase();
    await adminApi(page, 'POST', '/api/coupons', {
      coupon: code,
      description: 'Release check: bulk actions',
      status: 1,
      discount_amount: 5,
      discount_type: 'fixed_discount_to_entire_order'
    });
    const grid = gridUrl('/admin/coupons', { coupon: code });

    await test.step('Disable', async () => {
      await openGrid(page, grid, code);
      await selectRows(page, code);
      await confirmBulkAction(page, 'Disable', {
        heading: /Disable 1 coupons/
      });
      await expect(gridRow(page, code)).toContainText('Inactive');
    });

    await test.step('Enable', async () => {
      await openGrid(page, grid, code);
      await selectRows(page, code);
      await confirmBulkAction(page, 'Enable', {
        heading: /Enable 1 coupons/
      });
      await expect(gridRow(page, code)).toContainText('Active');
      await expect(gridRow(page, code)).not.toContainText('Inactive');
    });

    await test.step('Delete', async () => {
      await openGrid(page, grid, code);
      await selectRows(page, code);
      await confirmBulkAction(page, 'Delete', {
        heading: /Delete 1 coupons/
      });
      await expect(gridRow(page, code)).toHaveCount(0);
    });
  });

  test.describe(() => {
    // The grid's request is refused with 400 (see below); the browser logs
    // that answer. Only the refusal itself is checked.
    test.use({
      allowedErrors: allowed(
        /Request failed with status code 400/,
        /the server responded with a status of 400/
      )
    });

    test('R-BLK-07 Orders: Mark as shipped', async ({ adminPage: page }) => {
      // #1269: the grid posts no `items` to POST /api/orders/:id/shipments,
      // which requires them since #929, so the route answers 400.
      test.fail(
        true,
        'order grid: Mark as shipped sends no items, the API answers 400 (#1269)'
      );
      const world = await withAdminApi((api) => checkoutWorld(api));
      const order = await placeCodOrder(world, [
        { product: world.product, qty: 1 }
      ]);
      await openGrid(
        page,
        gridUrl('/admin/orders', { keyword: order.email }),
        order.orderNumber
      );
      await selectRows(page, order.orderNumber);
      await bulkButton(page, 'Mark as shipped').click();
      await expect(confirmation(page)).toContainText(/Fulfill 1 orders/);
      const answer = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === `/api/orders/${order.uuid}/shipments` &&
          r.request().method() === 'POST'
      );
      const reloaded = page.waitForEvent('load');
      // Today the page never reloads; do not report that a second time.
      reloaded.catch(() => undefined);
      await confirmationButton(page, 'Mark as shipped').click();
      const res = await answer;
      expect(
        res.status(),
        `POST shipments answered ${res.status()}: ${await res.text()}`
      ).toBe(200);
      await reloaded;
      await page.reload();
      await expect(gridRow(page, order.orderNumber)).toContainText('Shipped');
    });
  });

  test('R-BLK-08 The bulk Delete confirmation is an alertdialog with a name, and Escape closes it', async ({
    adminPage: page
  }) => {
    test.fail(
      true,
      '#1261: the legacy alert is aria-hidden, with no alertdialog role and no Escape'
    );
    const product = await createProduct(page, 'Dialog');
    await openGrid(page, productGrid(product.sku), product.name);
    await selectRows(page, product.name);
    await bulkButton(page, 'Delete').click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible({ timeout: 5_000 });
    await expect(dialog).toHaveAccessibleName(/Delete 1 products/);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(gridRow(page, product.name)).toHaveCount(1);
  });

  test.describe(() => {
    // The test makes the second DELETE answer 500 on purpose: the 5xx answer
    // and what the page logs about it are expected; the missing toast is not.
    test.use({
      allowedErrors: allowed(
        /\/api\/products\/[0-9a-f-]+$/,
        /Request failed with status code 500/,
        /the server responded with a status of 500/
      )
    });

    test('R-BLK-09 A bulk Delete that fails for one product says so in an error toast', async ({
      adminPage: page
    }) => {
      test.fail(
        true,
        '#1261: Promise.all rejects, the alert only logs it; no message to the merchant'
      );
      const first = await createProduct(page, 'Keep');
      const second = await createProduct(page, 'Fail');
      await page.route(`**/api/products/${second.uuid}`, (route) =>
        route.request().method() === 'DELETE'
          ? route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: JSON.stringify({
                error: { status: 500, message: 'Release check: refused' }
              })
            })
          : route.continue()
      );
      await openGrid(
        page,
        productGrid(first.sku, second.sku),
        first.name,
        second.name
      );
      await selectRows(page, first.name, second.name);
      await bulkButton(page, 'Delete').click();
      await expect(confirmation(page)).toContainText(/Delete 2 products/);
      const refused = page.waitForResponse(
        (r) =>
          r.url().endsWith(`/api/products/${second.uuid}`) &&
          r.request().method() === 'DELETE'
      );
      await confirmationButton(page, 'Delete').click();
      expect((await refused).status()).toBe(500);
      await expect(
        page.locator('[data-sonner-toast][data-type="error"]')
      ).toBeVisible({ timeout: 5_000 });
    });
  });
});
