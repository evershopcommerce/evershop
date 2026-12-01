// Admin edit forms, used the way a merchant uses them: open the edit page of a
// record, change something (or nothing at all), press Save, reload the page
// and check what it shows.
//
// Until this file the release check created records through the admin but
// never saved an existing one through its edit form, and 2.4.0 shipped with
// edit saves the API refused, because the forms send "" for "none" and the
// update services stopped turning it into null:
//   - every save of a top-level category (parent_id ""), which also blocked
//     its Related products rules card;
//   - a product whose category was unassigned (category_id "");
//   - a coupon without dates (start_date "": into a timestamp column).
//
// So each edit form is saved unchanged, in the states where a field is empty
// (top-level, no category, no dates), and the "remove" actions (Unlink,
// Unassign, clearing a date) are done with the form's own controls. The
// starting records come from the REST API (the coupon from its admin form,
// see R-CHK-03); every save under test is the form's own request. The tests
// share their records (serial), never data of another spec file.
//
// Logins: none (the saved admin session). API calls: about 50 (set-up, the
// saves, and what the edit pages fetch), well under the 120 a minute limit.
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../support/test';
import { adminStateFile, releaseStore, unique } from '../support/store';
import { KNOWN_BUGS } from '../support/knownBugs';
import { adminApi, adminGraphql, allowed, saveForm } from '../support/catalog';
import { hydrated } from '../support/customer';

const suffix = unique('e').slice(2).toLowerCase();

/** A description / content value the block editor reads, with fixed ids. */
const blocks = (text: string) => [
  {
    id: `r-${suffix}`,
    size: 1,
    className: 'md:grid-cols-1',
    columns: [
      {
        id: `c-${suffix}`,
        size: 1,
        className: 'md:col-span-1',
        data: {
          time: 1,
          version: '2.31.0',
          blocks: [{ id: `b-${suffix}`, type: 'paragraph', data: { text } }]
        }
      }
    ]
  }
];

const record = (label: string) => ({
  name: `RE ${label} ${suffix}`,
  urlKey: `re-${label.toLowerCase().replace(/\s+/g, '-')}-${suffix}`,
  id: 0,
  uuid: ''
});
const parentCategory = record('Parent');
const childCategory = record('Child');
const topCategory = record('Top');
const productInCategory = {
  ...record('Tee'),
  sku: `RE-TEE-${suffix}`.toUpperCase()
};
const productNoCategory = {
  ...record('Mug'),
  sku: `RE-MUG-${suffix}`.toUpperCase()
};
const collection = {
  ...record('Collection'),
  code: `re_col_${suffix.replace(/-/g, '_')}`
};
const cmsPage = record('Page');
const attribute = {
  ...record('Finish'),
  code: `re_fin_${suffix.replace(/-/g, '_')}`
};
const coupon = {
  code: unique('RE')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase(),
  uuid: ''
};

/** Open an admin edit form and wait for React and for what the page fetches. */
async function openForm(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await hydrated(page.getByRole('button', { name: 'Save', exact: true }));
  await page.waitForLoadState('networkidle');
}

/** Reload and wait again. */
async function reloadForm(page: Page): Promise<void> {
  await page.reload();
  await hydrated(page.getByRole('button', { name: 'Save', exact: true }));
  await page.waitForLoadState('networkidle');
}

/**
 * Click `target` until `effect` shows. The product and category edit pages
 * fail hydration (KNOWN_BUGS.nestedButtonHydration) and React renders them
 * again in the browser; a click on the server's markup in between is lost
 * (R-EDT-06 lost its Unassign click that way). Only for clicks that send no
 * request, and it clicks only while the effect is not there yet.
 */
async function clickUntil(target: Locator, effect: Locator): Promise<void> {
  await expect(async () => {
    if (!(await effect.isVisible())) await target.click({ timeout: 2_000 });
    await expect(effect).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

/** yyyy-mm-dd, `days` from today (what a date input holds). */
function dateFromToday(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

// Not serial: one failure must not hide the others (a release check reports
// every one). After a failure Playwright starts a new worker, which runs
// beforeAll again and makes a fresh set of records. Only the coupon tests
// build on each other, so they alone are serial.
test.describe('R-EDT admin edit forms', () => {
  test.beforeAll(async ({ browser }) => {
    const ctx = await browser.newContext({
      storageState: adminStateFile(),
      baseURL: releaseStore().baseUrl
    });
    const page = await ctx.newPage();
    const category = async (
      c: typeof parentCategory,
      extra: Record<string, unknown> = {}
    ) => {
      const created = await adminApi(page, 'POST', '/api/categories', {
        name: c.name,
        url_key: c.urlKey,
        meta_title: c.name,
        meta_description: `${c.name} for the release check`,
        description: blocks(`${c.name} description`),
        status: 1,
        include_in_nav: 1,
        show_products: 1,
        ...extra
      });
      c.id = created.category_id;
      c.uuid = created.uuid;
      expect(c.uuid, `${c.name} was created`).toBeTruthy();
    };
    await category(parentCategory);
    await category(childCategory, { parent_id: parentCategory.id });
    await category(topCategory);

    const { taxClasses } = await adminGraphql(
      page,
      'query { taxClasses { items { taxClassId name } } }'
    );
    const taxClass =
      taxClasses.items.find((t: any) => t.name === 'Taxable Goods') ??
      taxClasses.items[0];
    expect(taxClass, 'a tax class exists').toBeTruthy();
    const product = async (
      p: typeof productInCategory,
      extra: Record<string, unknown>
    ) => {
      const created = await adminApi(page, 'POST', '/api/products', {
        name: p.name,
        sku: p.sku,
        url_key: p.urlKey,
        meta_title: p.name,
        price: 20,
        qty: 10,
        weight: 0.5,
        manage_stock: 1,
        stock_availability: 1,
        status: 1,
        visibility: 1,
        group_id: 1,
        tax_class: taxClass.taxClassId,
        // A shippable product needs a package, which a fresh store does not
        // have; shipping is not what these tests are about.
        no_shipping_required: true,
        description: blocks(`${p.name} description`),
        ...extra
      });
      p.uuid = created.uuid;
      expect(p.uuid, `${p.name} was created`).toBeTruthy();
    };
    await product(productInCategory, { category_id: parentCategory.id });
    await product(productNoCategory, {});

    const createdCollection = await adminApi(page, 'POST', '/api/collections', {
      name: collection.name,
      code: collection.code,
      description: blocks(`${collection.name} description`)
    });
    collection.uuid = createdCollection.uuid;
    const createdPage = await adminApi(page, 'POST', '/api/pages', {
      name: cmsPage.name,
      url_key: cmsPage.urlKey,
      status: 1,
      content: blocks(`${cmsPage.name} content`),
      meta_title: cmsPage.name,
      meta_description: `${cmsPage.name} for the release check`
    });
    cmsPage.uuid = createdPage.uuid;
    const createdAttribute = await adminApi(page, 'POST', '/api/attributes', {
      attribute_name: attribute.name,
      attribute_code: attribute.code,
      type: 'select',
      is_required: 0,
      display_on_frontend: 1,
      is_filterable: 0,
      sort_order: 0,
      groups: [1],
      options: [{ option_text: 'Matte' }, { option_text: 'Gloss' }]
    });
    attribute.uuid = createdAttribute.uuid;
    expect(
      [collection.uuid, cmsPage.uuid, attribute.uuid].every(Boolean),
      'the collection, the page and the attribute were created'
    ).toBeTruthy();
    await ctx.close();
  });

  test.describe(() => {
    // The category edit page logs a known hydration error: the nested
    // <button> of its "Add Products" dialog (categoryEdit/Products.tsx).
    test.use({
      allowedErrors: allowed(KNOWN_BUGS.nestedButtonHydration.message)
    });

    test('R-EDT-01 A top-level category saves with no change, and stays top-level', async ({
      adminPage: page
    }) => {
      await openForm(page, `/admin/categories/edit/${topCategory.uuid}`);
      await expect(
        page.getByRole('button', { name: 'Select category' })
      ).toBeVisible();
      await saveForm(page, 'PATCH', /^\/api\/categories\//);

      await reloadForm(page);
      await expect(page.locator('input[name="name"]')).toHaveValue(
        topCategory.name
      );
      await expect(
        page.getByRole('button', { name: 'Select category' })
      ).toBeVisible();
    });

    test('R-EDT-02 The Related products rules of a top-level category: the override is saved and kept', async ({
      adminPage: page
    }) => {
      await openForm(page, `/admin/categories/edit/${topCategory.uuid}`);
      const override = page.getByRole('switch', {
        name: 'Override the global rules for this category'
      });
      await expect(override).toHaveAttribute('aria-checked', 'false');
      await clickUntil(override, page.getByText('Overridden on this category'));
      await expect(override).toHaveAttribute('aria-checked', 'true');
      await saveForm(page, 'PATCH', /^\/api\/categories\//);

      await reloadForm(page);
      await expect(override).toHaveAttribute('aria-checked', 'true');
      await expect(page.getByText('Overridden on this category')).toBeVisible();
    });

    test('R-EDT-03 Unlink a sub-category from its parent: it is top-level after the save', async ({
      adminPage: page
    }) => {
      await openForm(page, `/admin/categories/edit/${childCategory.uuid}`);
      await expect(
        page.getByText(parentCategory.name, { exact: true })
      ).toBeVisible();
      await clickUntil(
        page.getByRole('link', { name: 'Unlink', exact: true }),
        page.getByRole('button', { name: 'Select category' })
      );
      await saveForm(page, 'PATCH', /^\/api\/categories\//);

      await reloadForm(page);
      await expect(
        page.getByRole('button', { name: 'Select category' })
      ).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'Unlink', exact: true })
      ).toHaveCount(0);
    });

    test('R-EDT-04 Give a top-level category a parent with the picker: it is kept after the save', async ({
      adminPage: page
    }) => {
      await openForm(page, `/admin/categories/edit/${topCategory.uuid}`);
      const dialog = page.getByRole('dialog');
      await clickUntil(
        page.getByRole('button', { name: 'Select category' }),
        dialog
      );
      await clickUntil(
        dialog.getByRole('link', { name: parentCategory.name, exact: true }),
        page.getByRole('link', { name: 'Unlink', exact: true })
      );
      await expect(dialog).toBeHidden();
      await expect(
        page.getByText(parentCategory.name, { exact: true })
      ).toBeVisible();
      await saveForm(page, 'PATCH', /^\/api\/categories\//);

      await reloadForm(page);
      await expect(
        page.getByText(parentCategory.name, { exact: true })
      ).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'Unlink', exact: true })
      ).toBeVisible();
    });
  });

  test.describe(() => {
    // The product form logs a known hydration error (nested <button>).
    test.use({
      allowedErrors: allowed(KNOWN_BUGS.nestedButtonHydration.message)
    });

    test('R-EDT-05 A product with a category saves with no change, and keeps its category', async ({
      adminPage: page
    }) => {
      await openForm(page, `/admin/products/edit/${productInCategory.uuid}`);
      await expect(
        page.getByText(parentCategory.name, { exact: true })
      ).toBeVisible();
      await saveForm(page, 'PATCH', /^\/api\/products\//);

      await reloadForm(page);
      await expect(page.locator('input[name="name"]')).toHaveValue(
        productInCategory.name
      );
      await expect(
        page.getByText(parentCategory.name, { exact: true })
      ).toBeVisible();
    });

    test('R-EDT-06 Unassign the category of a product: it has none after the save', async ({
      adminPage: page
    }) => {
      await openForm(page, `/admin/products/edit/${productInCategory.uuid}`);
      await clickUntil(
        page.getByRole('link', { name: 'Unassign', exact: true }),
        page.getByRole('button', { name: 'Select category' })
      );
      await saveForm(page, 'PATCH', /^\/api\/products\//);

      await reloadForm(page);
      await expect(
        page.getByRole('button', { name: 'Select category' })
      ).toBeVisible();
      await expect(
        page.getByText(parentCategory.name, { exact: true })
      ).toHaveCount(0);
    });

    test('R-EDT-07 A product without a category saves with no change', async ({
      adminPage: page
    }) => {
      await openForm(page, `/admin/products/edit/${productNoCategory.uuid}`);
      await saveForm(page, 'PATCH', /^\/api\/products\//);

      await reloadForm(page);
      await expect(page.locator('input[name="name"]')).toHaveValue(
        productNoCategory.name
      );
      await expect(
        page.getByRole('button', { name: 'Select category' })
      ).toBeVisible();
    });
  });

  test.describe.serial('R-EDT coupon', () => {
    test('R-EDT-08 A coupon made in the admin without dates saves again with no change', async ({
      adminPage: page
    }) => {
      await openForm(page, '/admin/coupon/new');
      await page.locator('input[name="coupon"]').fill(coupon.code);
      await page
        .locator('textarea[name="description"]')
        .fill('Release check: edit form');
      await page.locator('input[name="discount_amount"]').fill('10');
      await page
        .getByRole('radio', { name: 'Percentage discount to entire order' })
        .click();
      // Not saveForm: the form opens the edit page as soon as the POST
      // answers, and the browser drops that response's body (as in R-CHK-03).
      const [created] = await Promise.all([
        page.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === '/api/coupons' &&
            r.request().method() === 'POST'
        ),
        page.getByRole('button', { name: 'Save', exact: true }).click()
      ]);
      expect(created.status(), 'creating the coupon').toBe(200);
      await page.waitForURL(/\/admin\/coupon\/edit\//);
      coupon.uuid = page.url().split('/').pop() ?? '';
      await hydrated(page.getByRole('button', { name: 'Save', exact: true }));
      await page.waitForLoadState('networkidle');
      await expect(page.locator('input[name="start_date"]')).toHaveValue('');

      await saveForm(page, 'PATCH', /^\/api\/coupons\//);
      await reloadForm(page);
      await expect(page.locator('input[name="coupon"]')).toHaveValue(
        coupon.code
      );
      await expect(page.locator('input[name="start_date"]')).toHaveValue('');
      await expect(page.locator('input[name="end_date"]')).toHaveValue('');
    });

    test('R-EDT-09 Give the coupon a start and an end date: they are kept', async ({
      adminPage: page
    }) => {
      const start = dateFromToday(0);
      const end = dateFromToday(30);
      await openForm(page, `/admin/coupon/edit/${coupon.uuid}`);
      await page.locator('input[name="start_date"]').fill(start);
      await page.locator('input[name="end_date"]').fill(end);
      await saveForm(page, 'PATCH', /^\/api\/coupons\//);

      await reloadForm(page);
      await expect(page.locator('input[name="start_date"]')).toHaveValue(start);
      await expect(page.locator('input[name="end_date"]')).toHaveValue(end);
    });

    test('R-EDT-10 Clear both dates of the coupon: it has none after the save', async ({
      adminPage: page
    }) => {
      await openForm(page, `/admin/coupon/edit/${coupon.uuid}`);
      await expect(page.locator('input[name="start_date"]')).not.toHaveValue(
        ''
      );
      await page.locator('input[name="start_date"]').fill('');
      await page.locator('input[name="end_date"]').fill('');
      await saveForm(page, 'PATCH', /^\/api\/coupons\//);

      await reloadForm(page);
      await expect(page.locator('input[name="start_date"]')).toHaveValue('');
      await expect(page.locator('input[name="end_date"]')).toHaveValue('');
    });
  });

  test.describe(() => {
    // The collection edit page logs the same known hydration error: the
    // nested <button> of its "Add Products" dialog (collectionEdit/Products.tsx).
    test.use({
      allowedErrors: allowed(KNOWN_BUGS.nestedButtonHydration.message)
    });

    test('R-EDT-11 A collection saves with no change', async ({
      adminPage: page
    }) => {
      await openForm(page, `/admin/collections/edit/${collection.uuid}`);
      await saveForm(page, 'PATCH', /^\/api\/collections\//);
      await reloadForm(page);
      await expect(page.locator('input[name="name"]')).toHaveValue(
        collection.name
      );
    });
  });

  test('R-EDT-12 A CMS page saves with no change', async ({
    adminPage: page
  }) => {
    await openForm(page, `/admin/pages/edit/${cmsPage.uuid}`);
    await saveForm(page, 'PATCH', /^\/api\/pages\//);
    await reloadForm(page);
    await expect(page.locator('input[name="name"]')).toHaveValue(cmsPage.name);
  });

  test('R-EDT-13 A select attribute saves with no change, and keeps its options', async ({
    adminPage: page
  }) => {
    await openForm(page, `/admin/attributes/edit/${attribute.uuid}`);
    await saveForm(page, 'PATCH', /^\/api\/attributes\//);
    await reloadForm(page);
    await expect(page.locator('input[name="attribute_name"]')).toHaveValue(
      attribute.name
    );
    for (const option of ['Matte', 'Gloss']) {
      await expect(
        page.locator(`input[value="${option}"]`).first()
      ).toBeVisible();
    }
  });
});
