// Bulk actions of the content grids (CMS pages, widgets, landing pages, the
// blog, contact messages, imports, webhooks), used the way a merchant uses
// them: open the grid on the test's own record, tick it, pick the action,
// confirm it when the grid asks, and check what the grid shows after a reload.
//
// The second half of the safety net for issue #1261 (the legacy alert,
// components/common/modal/Alert.jsx, replaced by the UI kit's ConfirmDialog);
// see 09-bulk-actions-catalog for the first half and the `test.fail()` cases.
// Approve / Mark spam (comments) and Mark read / unread / spam (contact
// messages) do not ask; their Delete does.
//
// Each test makes its own records with unique names (the admin REST API; the
// comment and the contact message through the storefront's public POSTs, as a
// visitor sends them) and opens its grid filtered to them. The webhook grid
// has no filter: its test finds its row by the unique name. Not serial.
//
// R-BLK-20 is marked `test.fail()`: the blog category and post grids fail
// hydration (KNOWN_BUGS.statusCellHydration), which R-BLK-13 and 14 allow.
// It makes its own category and post, so it does not depend on other tests.
//
// Logins: none (the saved admin session; the public POSTs are not in the auth
// tier). API calls: about 40 in all (set-up, one call per record per action),
// well under the 120 a minute limit.
import { request as playwrightRequest, type Page } from '@playwright/test';
import { allowed, expect, test } from '../support/test';
import { releaseStore, unique } from '../support/store';
import { KNOWN_BUGS } from '../support/knownBugs';
import { adminApi } from '../support/catalog';
import {
  confirmBulkAction,
  directBulkAction,
  gridRow,
  gridUrl,
  openGrid,
  selectRows
} from '../support/grid';

const token = () => unique('blk').replace(/[^a-z0-9]/gi, '');

/**
 * Disable, Enable and Delete one record of a grid that uses the shared
 * Status cell (Active / Inactive). `noun` is the plural in the alert heading.
 */
async function disableEnableDelete(
  page: Page,
  grid: string,
  name: string,
  noun: string
): Promise<void> {
  await test.step('Disable', async () => {
    await openGrid(page, grid, name);
    await selectRows(page, name);
    await confirmBulkAction(page, 'Disable', {
      heading: new RegExp(`Disable 1 ${noun}`)
    });
    await expect(gridRow(page, name)).toContainText('Inactive');
  });
  await test.step('Enable', async () => {
    await openGrid(page, grid, name);
    await selectRows(page, name);
    await confirmBulkAction(page, 'Enable', {
      heading: new RegExp(`Enable 1 ${noun}`)
    });
    await expect(gridRow(page, name)).toContainText('Active');
    await expect(gridRow(page, name)).not.toContainText('Inactive');
  });
  await test.step('Delete', async () => {
    await openGrid(page, grid, name);
    await selectRows(page, name);
    await confirmBulkAction(page, 'Delete', {
      heading: new RegExp(`Delete 1 ${noun}`)
    });
    await expect(gridRow(page, name)).toHaveCount(0);
  });
}

/**
 * The status badge of a comment or contact message row, by its exact text:
 * the row also has buttons such as "Mark unread" and "Spam", and its cells'
 * text runs together ("…not setread"), so a substring check proves nothing.
 */
const badge = (page: Page, row: string, status: string) =>
  gridRow(page, row).getByText(status, { exact: true });

/** A storefront POST as a visitor sends it: its own context, no admin session. */
async function publicPost(url: string, data: unknown): Promise<void> {
  const visitor = await playwrightRequest.newContext({
    baseURL: releaseStore().baseUrl
  });
  try {
    const res = await visitor.post(url, { data });
    const body = await res.json().catch(() => null);
    expect(
      res.ok() && !body?.error,
      `POST ${url} → ${res.status()}: ${JSON.stringify(body?.error)}`
    ).toBe(true);
  } finally {
    await visitor.dispose();
  }
}

/** A published blog post without a category (comments are moderated). */
async function createPost(page: Page, tag: string) {
  const name = `BLK Post ${tag}`;
  const post = await adminApi(page, 'POST', '/api/blog/posts', {
    name,
    url_key: `blk-post-${tag}`,
    status: 1
  });
  expect(post.uuid, `${name} was created`).toBeTruthy();
  return { name, uuid: post.uuid as string };
}

test.describe('R-BLK content bulk actions', () => {
  test('R-BLK-10 CMS pages: Disable, Enable and Delete', async ({
    adminPage: page
  }) => {
    const tag = token();
    const name = `BLK Page ${tag}`;
    await adminApi(page, 'POST', '/api/pages', {
      name,
      url_key: `blk-page-${tag}`,
      status: 1,
      content: [],
      meta_title: name
    });
    await disableEnableDelete(
      page,
      gridUrl('/admin/pages', { name }),
      name,
      'pages'
    );
  });

  test.describe(() => {
    // The widget grid logs the known hydration error of its "New widget"
    // dialog (cms/pages/admin/widgetGrid/NewWidgetButton.tsx).
    test.use({
      allowedErrors: allowed(KNOWN_BUGS.nestedButtonHydration.message)
    });

    test('R-BLK-11 Widgets: Disable, Enable and Delete', async ({
      adminPage: page
    }) => {
      const name = `BLK Widget ${token()}`;
      await adminApi(page, 'POST', '/api/widgets', {
        name,
        type: 'separator',
        status: 1,
        settings: {},
        area: [],
        route: []
      });
      await disableEnableDelete(
        page,
        gridUrl('/admin/widgets', { name }),
        name,
        'widgets'
      );
    });
  });

  test('R-BLK-12 Landing pages: Disable, Enable and Delete', async ({
    adminPage: page
  }) => {
    const tag = token();
    const name = `BLK Landing ${tag}`;
    await adminApi(page, 'POST', '/api/landing-pages', {
      name,
      url_key: `blk-landing-${tag}`,
      status: 1
    });
    await disableEnableDelete(
      page,
      gridUrl('/admin/landing-pages', { name }),
      name,
      'landing pages'
    );
  });

  test.describe(() => {
    // The blog category and post grids log a known hydration error (a
    // <td> inside a <td>, KNOWN_BUGS.statusCellHydration; R-BLK-20).
    test.use({
      allowedErrors: allowed(KNOWN_BUGS.statusCellHydration.message)
    });

    test('R-BLK-13 Blog categories: Disable, Enable and Delete', async ({
      adminPage: page
    }) => {
      const tag = token();
      const name = `BLK Blog category ${tag}`;
      await adminApi(page, 'POST', '/api/blog/categories', {
        name,
        url_key: `blk-blog-category-${tag}`,
        status: 1
      });
      await disableEnableDelete(
        page,
        gridUrl('/admin/blog/categories', { name }),
        name,
        'categories'
      );
    });

    test('R-BLK-14 Blog posts: Unpublish, Publish and Delete', async ({
      adminPage: page
    }) => {
      const { name } = await createPost(page, token());
      const grid = gridUrl('/admin/blog/posts', { name });

      await test.step('Unpublish', async () => {
        await openGrid(page, grid, name);
        await selectRows(page, name);
        await confirmBulkAction(page, 'Unpublish', {
          heading: /Unpublish 1 posts/
        });
        await expect(gridRow(page, name)).toContainText('Inactive');
      });
      await test.step('Publish', async () => {
        await openGrid(page, grid, name);
        await selectRows(page, name);
        await confirmBulkAction(page, 'Publish', {
          heading: /Publish 1 posts/
        });
        await expect(gridRow(page, name)).toContainText('Active');
        await expect(gridRow(page, name)).not.toContainText('Inactive');
      });
      await test.step('Delete', async () => {
        await openGrid(page, grid, name);
        await selectRows(page, name);
        await confirmBulkAction(page, 'Delete', {
          heading: /Delete 1 posts/
        });
        await expect(gridRow(page, name)).toHaveCount(0);
      });
    });
  });

  test('R-BLK-15 Blog tags: Delete', async ({ adminPage: page }) => {
    const tag = token();
    const name = `BLK Tag ${tag}`;
    await adminApi(page, 'POST', '/api/blog/tags', {
      name,
      url_key: `blk-tag-${tag}`
    });
    await openGrid(page, gridUrl('/admin/blog/tags', { name }), name);
    await selectRows(page, name);
    await confirmBulkAction(page, 'Delete', { heading: /Delete 1 tags/ });
    await expect(gridRow(page, name)).toHaveCount(0);
  });

  test('R-BLK-16 Blog comments: Approve, Mark spam and Delete', async ({
    adminPage: page
  }) => {
    const tag = token();
    const post = await createPost(page, tag);
    await publicPost('/api/blog/comments', {
      post_uuid: post.uuid,
      name: 'Release Visitor',
      email: `${tag}@release-check.test`,
      comment: `Comment ${tag} from the release check`
    });
    const grid = gridUrl('/admin/blog/comments', { keyword: tag });

    await test.step('the new comment waits for moderation', async () => {
      await openGrid(page, grid, tag);
      await expect(badge(page, tag, 'pending')).toBeVisible();
    });
    await test.step('Approve', async () => {
      await selectRows(page, tag);
      await directBulkAction(page, 'Approve');
      await expect(badge(page, tag, 'approved')).toBeVisible();
    });
    await test.step('Mark spam', async () => {
      await openGrid(page, grid, tag);
      await selectRows(page, tag);
      await directBulkAction(page, 'Mark spam');
      await expect(badge(page, tag, 'spam')).toBeVisible();
    });
    await test.step('Delete', async () => {
      await openGrid(page, grid, tag);
      await selectRows(page, tag);
      await confirmBulkAction(page, 'Delete', {
        heading: /Delete 1 comments/
      });
      await expect(gridRow(page, tag)).toHaveCount(0);
    });
  });

  test('R-BLK-17 Contact messages: Mark read, Mark unread, Mark spam and Delete', async ({
    adminPage: page
  }) => {
    const tag = token();
    await publicPost('/api/contact', {
      name: 'Release Visitor',
      email: `${tag}@release-check.test`,
      subject: 'Release check',
      message: `Message ${tag} from the release check`
    });
    const inbox = gridUrl('/admin/contact-submissions', { keyword: tag });
    const spam = gridUrl('/admin/contact-submissions', {
      keyword: tag,
      'status[operation]': 'eq',
      'status[value]': 'spam'
    });

    await test.step('Mark read', async () => {
      await openGrid(page, inbox, tag);
      await expect(badge(page, tag, 'unread')).toBeVisible();
      await selectRows(page, tag);
      await directBulkAction(page, 'Mark read');
      await expect(badge(page, tag, 'read')).toBeVisible();
      await expect(badge(page, tag, 'unread')).toHaveCount(0);
    });
    await test.step('Mark unread', async () => {
      await openGrid(page, inbox, tag);
      await selectRows(page, tag);
      await directBulkAction(page, 'Mark unread');
      await expect(badge(page, tag, 'unread')).toBeVisible();
    });
    await test.step('Mark spam: it moves to the Spam tab', async () => {
      await openGrid(page, inbox, tag);
      await selectRows(page, tag);
      await directBulkAction(page, 'Mark spam');
      await openGrid(page, spam, tag);
      await expect(badge(page, tag, 'spam')).toBeVisible();
    });
    await test.step('Delete', async () => {
      await selectRows(page, tag);
      await confirmBulkAction(page, 'Delete', {
        heading: /Delete 1 messages/
      });
      await expect(gridRow(page, tag)).toHaveCount(0);
    });
  });

  test('R-BLK-18 Imports: Delete', async ({ adminPage: page }) => {
    const fileName = `${token()}.csv`;
    // Multipart: `entity` must come before `file` (modules/import/web/upload.ts).
    const res = await page.request.post('/api/import-jobs', {
      headers: { 'X-Import-Request': '1' },
      multipart: {
        entity: 'category',
        file: {
          name: fileName,
          mimeType: 'text/csv',
          buffer: Buffer.from('name,url_key\nRelease check,release-check\n')
        }
      }
    });
    expect(res.ok(), `POST /api/import-jobs → ${res.status()}`).toBe(true);
    await openGrid(
      page,
      gridUrl('/admin/import', {
        'file[operation]': 'like',
        'file[value]': fileName
      }),
      fileName
    );
    await selectRows(page, fileName);
    await confirmBulkAction(page, 'Delete', {
      heading: /Delete the selected imports\?/
    });
    await expect(gridRow(page, fileName)).toHaveCount(0);
  });

  test('R-BLK-19 Webhooks: Delete', async ({ adminPage: page }) => {
    const name = `BLK Webhook ${token()}`;
    // Disabled: it never sends the orders other specs place, and the grid
    // lists it all the same.
    const { uuid } = await adminApi(page, 'POST', '/api/webhooks', {
      name,
      url: 'https://example.com/release-check-webhook',
      topics: ['order_placed'],
      enabled: false
    });
    try {
      // The webhook grid lists every webhook: no filter to open it with.
      await openGrid(page, '/admin/webhooks', name);
      await selectRows(page, name);
      await confirmBulkAction(page, 'Delete', {
        heading: /Delete the selected webhooks\?/
      });
      await expect(gridRow(page, name)).toHaveCount(0);
    } finally {
      // A failed run must not leave the webhook behind: the store keeps at
      // most 10. Not checked: after a passing run it is already gone (404).
      await page.request.delete(`/api/webhooks/${uuid}`);
    }
  });

  // Catches KNOWN_BUGS.statusCellHydration, which R-BLK-13 and 14 allow.
  // Not a dialog test: it is here because those two tests need a catcher.
  test('R-BLK-20 The blog category and post grids hydrate without an error', async ({
    adminPage: page
  }) => {
    test.fail(
      true,
      'blog grids nest the Status <td> in another <td>: React error #418 (#1268)'
    );
    // Its own rows: an empty grid renders no Status cell, and so no error.
    const tag = token();
    const categoryName = `BLK Hydration category ${tag}`;
    const category = await adminApi(page, 'POST', '/api/blog/categories', {
      name: categoryName,
      url_key: `blk-hydration-category-${tag}`,
      status: 1
    });
    const post = await createPost(page, `hydration${tag}`);
    try {
      for (const [path, name] of [
        ['/admin/blog/categories', categoryName],
        ['/admin/blog/posts', post.name]
      ]) {
        await page.goto(gridUrl(path, { name }));
        await expect(gridRow(page, name)).toBeVisible();
        await page.waitForLoadState('networkidle');
      }
    } finally {
      await page.request.delete(`/api/blog/categories/${category.uuid}`);
      await page.request.delete(`/api/blog/posts/${post.uuid}`);
    }
  });
});
