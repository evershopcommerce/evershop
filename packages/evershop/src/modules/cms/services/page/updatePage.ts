import {
  commit,
  rollback,
  select,
  startTransaction,
  update
} from '@evershop/postgres-query-builder';
import { getConnection } from '../../../../lib/postgres/connection.js';
import { CmsUrn } from '../../../../lib/urn/index.js';
import { hookable, hookBefore, hookAfter } from '../../../../lib/util/hookable.js';
import {
  getValue,
  getValueSync
} from '../../../../lib/util/registry.js';
import { sanitizeRawHtml } from '../../../../lib/util/sanitizeHtml.js';
import type { CmsPageRow, CmsPageDescriptionRow } from '../../../../types/db/index.js';
import { emptyStringsToDefaults } from '../../../base/services/emptyStringsToDefaults.js';
import { getAjv } from '../../../base/services/getAjv.js';
import { recordRedirect } from '../../../base/services/recordRedirect.js';
import pageDataSchema from './pageDataSchema.json' with { type: 'json' };
import {
  assertUrlKeyAvailable,
  syncPageUrlRewrite
} from './syncPageUrlRewrite.js';

function validatePageDataBeforeInsert(data): any {
  // No schema defaults: Ajv writes them into `data` in place, and an update may
  // carry only the fields to change. With defaults a status-only payload would
  // also write content [] and erase the page's content.
  const ajv = getAjv({ useDefaults: false });
  pageDataSchema.required = ['status'];
  const jsonSchema = getValueSync('updatePageDataJsonSchema', pageDataSchema, {});
  const validate = ajv.compile(jsonSchema);
  // A field sent as "" (an empty form field) still means its default.
  emptyStringsToDefaults(jsonSchema, data);
  const valid = validate(data);
  if (valid) {
    return data;
  } else {
    throw new Error(validate.errors[0].message);
  }
}

async function updatePageData(uuid, data, connection): Promise<CmsPageRow & CmsPageDescriptionRow> {
  const query = select().from('cms_page');
  query
    .leftJoin('cms_page_description')
    .on(
      'cms_page_description.cms_page_description_cms_page_id',
      '=',
      'cms_page.cms_page_id'
    );
  const page = await query.where('uuid', '=', uuid).load(connection);

  if (!page) {
    throw new Error('Requested page not found');
  }
  // Snapshot the old url_key before the description update overwrites it — used
  // for the old->new redirect below.
  const oldUrlKey = page.url_key;
  // On a url_key change, reject a slug that is unreachable or owned by another entity.
  if (data.url_key && data.url_key !== oldUrlKey) {
    await assertUrlKeyAvailable(connection, data.url_key, page.uuid);
  }
  const newPage = await update('cms_page')
    .given(data)
    .where('uuid', '=', uuid)
    .execute(connection);

  Object.assign(page, newPage);
  let description = {};
  try {
    description = await update('cms_page_description')
      .given(data)
      .where('cms_page_description_cms_page_id', '=', page.cms_page_id)
      .execute(connection);
  } catch (e) {
    if (!e.message.includes('No data was provided')) {
      throw e;
    }
  }

  // Keep the root-level friendly URL in sync with the (possibly new) url_key.
  await syncPageUrlRewrite(connection, {
    uuid: page.uuid,
    url_key: data.url_key ?? oldUrlKey
  });

  // On a rename, keep the old URL alive: 302 /<oldKey> -> /<newKey>.
  if (data.url_key && data.url_key !== oldUrlKey) {
    await recordRedirect(connection, {
      fromPath: `/${oldUrlKey}`,
      toPath: `/${data.url_key}`,
      entityUrn: CmsUrn.page(page.uuid)
    });
  }

  return {
    ...page,
    ...description
  };
}

/**
 * Update page service. This service will update a page with all related data
 * @param {String} uuid
 * @param {Object} data
 * @param {Object} context
 */
async function updatePage(uuid, data, context): Promise<CmsPageRow & CmsPageDescriptionRow> {
  const connection = await getConnection();
  await startTransaction(connection);
  try {
    const pageData = await getValue('pageDataBeforeUpdate', data);
    // Validate page data
    validatePageDataBeforeInsert(pageData);
    // Sanitize raw HTML blocks in EditorJS content
    if (pageData.content) {
      sanitizeRawHtml(pageData.content);
    }

    // Insert page data
    const page = await hookable(updatePageData, { ...context, connection })(
      uuid,
      pageData,
      connection
    );

    await commit(connection);
    return page;
  } catch (e) {
    await rollback(connection);
    throw e;
  }
}

export default async (uuid, data, context): Promise<CmsPageRow & CmsPageDescriptionRow> => {
  // Make sure the context is either not provided or is an object
  if (context && typeof context !== 'object') {
    throw new Error('Context must be an object');
  }
  const page = await hookable(updatePage, context)(uuid, data, context);
  return page;
};

export function hookBeforeUpdatePageData(
  callback: (
    this: Record<string, any>,
    ...args: [
    uuid: any,
    data: any,
    connection: any
    ]
  ) => void | Promise<void>,
  priority: number = 10
): void {
  hookBefore('updatePageData', callback, priority);
}

export function hookAfterUpdatePageData(
  callback: (
    this: Record<string, any>,
    ...args: [
    uuid: any,
    data: any,
    connection: any
    ]
  ) => void | Promise<void>,
  priority: number = 10
): void {
  hookAfter('updatePageData', callback, priority);
}

export function hookBeforeUpdatePage(
  callback: (
    this: Record<string, any>,
    ...args: [
    uuid: any,
    data: any,
    context: any
    ]
  ) => void | Promise<void>,
  priority: number = 10
): void {
  hookBefore('updatePage', callback, priority);
}

export function hookAfterUpdatePage(
  callback: (
    this: Record<string, any>,
    ...args: [
    uuid: any,
    data: any,
    context: any
    ]
  ) => void | Promise<void>,
  priority: number = 10
): void {
  hookAfter('updatePage', callback, priority);
}
