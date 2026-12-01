import '../../../../components/frontStore/customer/address/tests/unit/domSetup.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';

/**
 * The attribute list's group badge (attributeGrid/rows/GroupRow.tsx) opens a
 * rename dialog in the real alert (components/common/modal/Alert.jsx), in
 * React's PRODUCTION build, the way a store serves the page. 2.4 issue list
 * #41: "Clicking an attribute group badge leaves the page blank".
 *
 * Same cause as the Refund dialog (oms/tests/unit/refundButton.test.tsx):
 * the dialog's content holds GroupRow's react-hook-form `form`, the alert kept
 * it in an immer store that freezes, and React's production build (unlike the
 * development build) does not freeze elements first, so immer froze the form
 * and react-hook-form threw "object is not extensible". Released since the
 * react-hook-form migration (a079d52f, 2025-08-07).
 *
 * React picks its build from NODE_ENV when it is first loaded, and Jest gives
 * each test file its own modules, so NODE_ENV is set before the first import
 * of React below and restored right after. The production build has no act():
 * the helpers wait with real timers instead.
 */
const previousNodeEnv = process.env.NODE_ENV;
process.env.NODE_ENV = 'production';
const React = (await import('react')).default;
const { createRoot } = await import('react-dom/client');
const { Alert } = await import(
  '../../../../components/common/modal/Alert.js'
);
const { GroupRow } = await import(
  '../../pages/admin/attributeGrid/rows/GroupRow.js'
);
process.env.NODE_ENV = previousNodeEnv;

const group = {
  attributeGroupId: '1',
  updateApi: '/api/attributeGroups/0d3f5c3e-0000-4000-8000-000000000041',
  groupName: 'Apparel'
};

let container: HTMLElement | undefined;
let root: ReturnType<typeof createRoot> | undefined;
const errors: unknown[] = [];

/** Polls until `check` returns something truthy, or fails after `ms`. */
const waitFor = async <T,>(check: () => T, what: string, ms = 3000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};
const settle = () => new Promise((r) => setTimeout(r, 50));
const dialog = () => document.querySelector('.modal-wrapper[role="dialog"]');
const nameInput = () =>
  dialog()?.querySelector('input[name="group_name"]') as HTMLInputElement | null;
const groupLink = () =>
  [...document.querySelectorAll('a')].find((a) => a.textContent === 'Apparel');

const mount = async () => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container, {
    // React reports here an error it cannot recover from, and unmounts the
    // tree: in a browser, the blank page.
    onUncaughtError: (error) => errors.push(error)
  });
  root.render(
    <Alert>
      <table>
        <tbody>
          <tr>
            <GroupRow groups={[group]} />
          </tr>
        </tbody>
      </table>
    </Alert>
  );
  await waitFor(groupLink, 'the group badge');
};
/** Clicks the group badge; resolves once the dialog is up or React gave up. */
const openDialog = async () => {
  groupLink()!.click();
  await waitFor(() => nameInput() || errors.length, 'the rename dialog');
  await settle();
};

afterEach(async () => {
  root?.unmount();
  await settle();
  container?.remove();
  document.body.innerHTML = '';
  root = undefined;
  container = undefined;
  errors.length = 0;
  jest.restoreAllMocks();
});

describe('attribute group rename dialog (React production build)', () => {
  it('runs on the production build of React', () => {
    // A guard for the setup above: React's development build has act().
    expect('act' in React).toBe(false);
  });

  it('opens the dialog with the group name to edit', async () => {
    await mount();
    await openDialog();

    expect(errors.map(String)).toEqual([]);
    expect(dialog()?.textContent).toContain('Editing Apparel');
    expect(nameInput()?.value).toBe('Apparel');
  });

  it('sends the name to the group update API on Save', async () => {
    const fetchMock = jest.fn(async () => ({
      // A refusal: the dialog stays and shows the message, nothing reloads.
      json: async () => ({ error: { message: 'Refused by the test' } })
    }));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    await mount();
    await openDialog();

    const save = [...(dialog()?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'Save'
    );
    save?.click();
    await waitFor(
      () => fetchMock.mock.calls.length || errors.length,
      'the update request'
    );

    expect(errors.map(String)).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { method: string; body: string }
    ];
    expect(url).toBe(group.updateApi);
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ group_name: 'Apparel' });
  });
});
