import '../../../../frontStore/customer/address/tests/unit/domSetup.js';
import { afterEach, describe, expect, it } from '@jest/globals';

/**
 * The contract of the legacy alert dialog (components/common/modal/Alert.jsx)
 * towards its callers, in React's PRODUCTION build, the way a store serves
 * the page. 34 dialogs in 23 core files open it with `openAlert`, and it is a
 * public export, so extensions may too (replacing it with the UI kit's
 * ConfirmDialog and Dialog is a planned change).
 *
 * What a caller gives the alert stays the caller's: the alert keeps it as it
 * is and never freezes or changes it. The alert used to keep its state in
 * immer, which freezes what it stores; React's development build freezes
 * elements itself and immer stops at a frozen object, but the production
 * build does not, so immer froze objects held by the content (RefundButton's
 * react-hook-form `form`) and opening the dialog crashed the page. The
 * component tests oms/tests/unit/refundButton.test.tsx and
 * catalog/tests/unit/attributeGroupEditDialog.test.tsx cover the two callers
 * that hit it.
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
const { Alert, useAlertContext } = await import('../../Alert.js');
process.env.NODE_ENV = previousNodeEnv;

type AlertApi = {
  openAlert: (alert: Record<string, unknown>) => void;
  closeAlert: () => void;
  dispatchAlert: (action: { type: string; payload?: unknown }) => void;
};

let container: HTMLElement | undefined;
let root: ReturnType<typeof createRoot> | undefined;
// Reset after each test: an api of an unmounted root opens nothing.
let api: AlertApi | undefined;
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
const overlay = () => document.querySelector('.modal-overlay');
const dialogButtons = () =>
  [...(dialog()?.querySelectorAll('button') ?? [])] as HTMLButtonElement[];

function GrabApi() {
  api = useAlertContext() as AlertApi;
  return null;
}

/** Writes to an object of its caller, as react-hook-form writes to its `form`. */
function Writer({ live }: { live: Record<string, unknown> }) {
  live.renders = ((live.renders as number) ?? 0) + 1;
  React.useEffect(() => {
    live.mounted = true;
  }, [live]);
  return <p>Writer content</p>;
}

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
      <GrabApi />
    </Alert>
  );
  await waitFor(() => api, 'the alert context');
};
const open = async (alert: Record<string, unknown>) => {
  api!.openAlert(alert);
  await waitFor(() => dialog() || errors.length, 'the dialog');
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
  api = undefined;
});

describe('legacy alert dialog (React production build)', () => {
  it('runs on the production build of React', () => {
    // A guard for the setup above: React's development build has act().
    expect('act' in React).toBe(false);
  });

  it('shows the heading, the content and both actions', async () => {
    await mount();
    await open({
      heading: 'Delete 2 products',
      content: <p>Cannot be undone</p>,
      primaryAction: { title: 'Cancel', onAction: () => {}, variant: '' },
      secondaryAction: { title: 'Delete', onAction: () => {}, variant: 'destructive' }
    });

    expect(errors.map(String)).toEqual([]);
    expect(dialog()?.textContent).toContain('Delete 2 products');
    expect(dialog()?.textContent).toContain('Cannot be undone');
    expect(dialogButtons().map((b) => b.textContent)).toEqual(['Cancel', 'Delete']);
  });

  it('lets the content write to the objects it holds', async () => {
    const live: Record<string, unknown> = {};
    await mount();
    await open({ heading: 'Editing', content: <Writer live={live} /> });

    expect(errors.map(String)).toEqual([]);
    expect(dialog()?.textContent).toContain('Writer content');
    expect(live.mounted).toBe(true);
    expect(Object.isExtensible(live)).toBe(true);
  });

  it('neither freezes nor changes the objects a caller passes', async () => {
    const onAction = () => {};
    const primaryAction = { title: 'Cancel', onAction, variant: '' };
    await mount();
    await open({ heading: 'Confirm', content: 'Sure?', primaryAction });

    expect(Object.isFrozen(primaryAction)).toBe(false);
    expect(primaryAction).toEqual({ title: 'Cancel', onAction, variant: '' });
  });

  it('runs an action and closes when the caller calls closeAlert', async () => {
    let ran = 0;
    await mount();
    await open({
      heading: 'Confirm',
      content: 'Sure?',
      primaryAction: { title: 'Cancel', onAction: () => api!.closeAlert(), variant: '' },
      secondaryAction: { title: 'Go', onAction: () => { ran += 1; }, variant: '' }
    });

    dialogButtons()[1].click();
    await settle();
    expect(ran).toBe(1);

    dialogButtons()[0].click();
    await waitFor(() => overlay()?.classList.contains('fadeOut'), 'the closing state');
    // The dialog goes away when its fade-out animation ends. jsdom has no
    // AnimationEvent, so React listens to the prefixed name: send both.
    for (const name of ['animationend', 'webkitAnimationEnd']) {
      overlay()?.dispatchEvent(new window.Event(name, { bubbles: true }));
    }
    await waitFor(() => !dialog(), 'the dialog to go away');
    expect(errors.map(String)).toEqual([]);
  });

  it("merges an update into the open dialog without changing the caller's objects", async () => {
    const secondaryAction = { title: 'Delete', onAction: () => {}, variant: 'destructive' };
    await mount();
    await open({ heading: 'Delete', content: 'Sure?', secondaryAction });

    api!.dispatchAlert({ type: 'update', payload: { secondaryAction: { isLoading: true } } });
    await waitFor(() => dialogButtons()[0]?.disabled, 'the loading state');

    // The update kept the action's other fields: the same button, now busy.
    expect(dialogButtons()).toHaveLength(1);
    expect(dialogButtons()[0].querySelector('[role="status"]')).not.toBeNull();
    // The caller's object is untouched.
    expect(secondaryAction).not.toHaveProperty('isLoading');
    expect(errors.map(String)).toEqual([]);
  });

  it('replaces the content when an update brings a new element', async () => {
    await mount();
    await open({ heading: 'Step', content: <p>First step</p> });

    api!.dispatchAlert({ type: 'update', payload: { content: <p>Second step</p> } });
    await waitFor(() => dialog()?.textContent?.includes('Second step'), 'the new content');
    expect(dialog()?.textContent).not.toContain('First step');
    expect(errors.map(String)).toEqual([]);
  });
});
