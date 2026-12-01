import '../../../../components/frontStore/customer/address/tests/unit/domSetup.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';

/**
 * The admin order page's Refund button, with the real alert dialog around it
 * (components/common/modal/Alert.jsx), in React's PRODUCTION build, the way a
 * store serves the page. Nothing is mocked but the network: the bug lived
 * between the two components, and only in production.
 *
 * The alert keeps what it shows in an immer store, and immer freezes what it
 * stores. Since #1251 the dialog's content holds RefundButton's
 * react-hook-form `form`. React's development build freezes every element
 * itself, and immer stops at a frozen object, so in development (and in a
 * test on the development build) the form stayed writable. The production
 * build freezes nothing, immer froze the form through the element's props,
 * and opening the dialog threw "Cannot add property submitCount, object is
 * not extensible": the whole order page went blank (release checks R-STR-05
 * and R-PPL-04, 2026-12-01).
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
const { default: RefundButton } = await import(
  '../../pages/admin/orderEdit/RefundButton.js'
);
process.env.NODE_ENV = previousNodeEnv;

const order = {
  canRefund: true,
  refundApi: '/api/orders/0d3f5c3e-0000-4000-8000-000000000001/refund',
  grandTotal: { value: 49.5, currency: 'USD' }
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
const buttons = (scope: ParentNode, label: string) =>
  [...scope.querySelectorAll('button')].filter(
    (b) => b.textContent === label
  ) as HTMLButtonElement[];
const dialog = () => document.querySelector('.modal-wrapper[role="dialog"]');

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
      <RefundButton order={order} />
    </Alert>
  );
  await waitFor(() => buttons(document, 'Refund')[0], 'the Refund button');
};
/** Clicks the page's Refund button; resolves once the dialog is up or React gave up. */
const openDialog = async () => {
  buttons(document, 'Refund')[0].click();
  await waitFor(
    () => dialog()?.querySelector('input[name="amount"]') || errors.length,
    'the refund dialog'
  );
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

describe('RefundButton in the alert dialog (React production build)', () => {
  it('runs on the production build of React', () => {
    // A guard for the setup above: React's development build has act().
    expect('act' in React).toBe(false);
  });

  it('opens the refund dialog with the order total as the amount', async () => {
    await mount();
    await openDialog();

    expect(errors.map(String)).toEqual([]);
    expect(dialog()?.textContent).toContain('Refund amount');
    const amount = dialog()?.querySelector(
      'input[name="amount"]'
    ) as HTMLInputElement | null;
    expect(amount?.value).toBe('49.5');
  });

  it('posts the amount to the refund API when the dialog is confirmed', async () => {
    const fetchMock = jest.fn(async () => ({
      // A refusal: the dialog stays and shows the message, nothing reloads.
      json: async () => ({ error: { message: 'Refused by the test' } })
    }));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    await mount();
    await openDialog();

    // The dialog's own Refund button confirms.
    const confirm = buttons(dialog() ?? document, 'Refund')[0];
    confirm?.click();
    await waitFor(
      () => fetchMock.mock.calls.length || errors.length,
      'the refund request'
    );

    expect(errors.map(String)).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      { method: string; body: string }
    ];
    expect(url).toBe(order.refundApi);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ amount: 49.5 });
  });
});
