import '../../customer/address/tests/unit/domSetup.js';
import type { AppStateContextValue } from '@evershop/evershop/types/appContext';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest
} from '@jest/globals';

const errorMessage = 'Failed to load products. Please try again.';
const showError = jest.fn();
jest.unstable_mockModule('@components/common/ui/Sonner.js', () => ({
  toast: { error: showError }
}));

const React = (await import('react')).default;
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { AppProvider, useAppState } = await import(
  '../../../common/context/app.js'
);
const { DefaultPaginationRenderer, Pagination } = await import(
  '../../Pagination.js'
);

const firstPageUrl = '/products?limit=2&page=1';
const secondPageUrl = '/products?limit=2&page=2';
const firstPageData: AppStateContextValue = {
  graphqlResponse: { products: ['First product', 'Second product'] },
  config: {
    pageMeta: {
      route: {
        id: 'productListing',
        isAdmin: false,
        path: '/products',
        params: {},
        url: '/products'
      },
      title: 'All products',
      description: '',
      ogInfo: {},
      robots: '',
      canonicalUrl: '',
      keywords: [],
      baseUrl: 'http://localhost'
    },
    tax: { priceIncludingTax: false },
    catalog: { imageDimensions: { width: 400, height: 400 } }
  },
  propsMap: {},
  widgets: [],
  fetching: false
};
const secondPageData: AppStateContextValue = {
  ...firstPageData,
  graphqlResponse: { products: ['Third product', 'Fourth product'] }
};

const onPageChange = jest.fn<(page: number) => void>();
const fetchPage = jest.fn<typeof fetch>();

function ProductListing() {
  const { fetching, graphqlResponse } = useAppState();
  return (
    <>
      <div aria-label="Products" aria-busy={fetching}>
        {String(graphqlResponse.products)}
      </div>
      <Pagination
        total={4}
        limit={2}
        currentPage={1}
        scrollToTop={false}
        onPageChange={onPageChange}
        errorMessage={errorMessage}
      >
        {(props) => <DefaultPaginationRenderer renderProps={props} />}
      </Pagination>
    </>
  );
}

async function clickSecondPage(container: HTMLElement) {
  const link = Array.from(
    container.querySelectorAll<HTMLAnchorElement>('nav a')
  ).find((item) => item.textContent?.trim() === '2');
  if (!link) throw new Error('Second page link is missing');
  await act(async () => {
    link.click();
  });
}

describe('storefront pagination navigation', () => {
  let container: HTMLElement;
  let root: ReturnType<typeof createRoot>;
  const originalHistory = Object.getOwnPropertyDescriptor(
    globalThis,
    'history'
  );

  beforeEach(async () => {
    showError.mockClear();
    onPageChange.mockClear();
    fetchPage.mockReset();
    jest.spyOn(globalThis, 'fetch').mockImplementation(fetchPage);
    Object.defineProperty(globalThis, 'history', {
      configurable: true,
      value: window.history
    });
    window.history.replaceState(null, '', firstPageUrl);

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <AppProvider value={firstPageData}>
          <ProductListing />
        </AppProvider>
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    if (originalHistory) {
      Object.defineProperty(globalThis, 'history', originalHistory);
    } else {
      Reflect.deleteProperty(globalThis, 'history');
    }
    window.onpopstate = null;
    jest.restoreAllMocks();
  });

  it.each([
    {
      reason: 'the request rejects',
      response: () => Promise.reject(new TypeError('Failed to fetch'))
    },
    {
      reason: 'the server responds with HTTP 500',
      response: async () =>
        Response.json(
          { success: true, eContext: secondPageData },
          { status: 500 }
        )
    },
    {
      reason: 'the AJAX response reports failure',
      response: async () =>
        Response.json({ success: false, eContext: secondPageData })
    },
    {
      reason: 'page data is missing',
      response: async () => Response.json({ success: true })
    },
    {
      reason: 'the page context is empty',
      response: async () => Response.json({ success: true, eContext: {} })
    },
    {
      reason: 'the GraphQL response is malformed',
      response: async () =>
        Response.json({
          success: true,
          eContext: { ...secondPageData, graphqlResponse: null }
        })
    }
  ])(
    'retains the previous page and reports an error when $reason',
    async ({ response }) => {
      const historyLength = window.history.length;
      fetchPage.mockImplementationOnce(response);

      await clickSecondPage(container);

      expect(window.location.pathname + window.location.search).toBe(
        firstPageUrl
      );
      expect(window.history.length).toBe(historyLength);
      expect(
        container.querySelector('[aria-current="page"]')?.textContent
      ).toBe('1');
      expect(
        container.querySelector('[aria-label="Products"]')?.textContent
      ).toBe('First product,Second product');
      expect(
        container.querySelector('[aria-busy]')?.getAttribute('aria-busy')
      ).toBe('false');
      expect(onPageChange).not.toHaveBeenCalled();
      expect(showError).toHaveBeenCalledTimes(1);
      expect(showError).toHaveBeenCalledWith(errorMessage);
    }
  );

  it('keeps a successful navigation when the page change callback throws', async () => {
    onPageChange.mockImplementationOnce(() => {
      throw new Error('Page change callback failed');
    });
    fetchPage.mockResolvedValueOnce(
      Response.json({ success: true, eContext: secondPageData })
    );

    await clickSecondPage(container);

    expect(window.location.pathname + window.location.search).toBe(
      secondPageUrl
    );
    expect(container.querySelector('[aria-current="page"]')?.textContent).toBe(
      '2'
    );
    expect(
      container.querySelector('[aria-label="Products"]')?.textContent
    ).toBe('Third product,Fourth product');
    expect(showError).not.toHaveBeenCalled();
  });

  it('loads the requested page when retrying after a failure', async () => {
    fetchPage
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        Response.json({ success: true, eContext: secondPageData })
      );

    await clickSecondPage(container);
    await clickSecondPage(container);

    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(window.location.pathname + window.location.search).toBe(
      secondPageUrl
    );
    expect(container.querySelector('[aria-current="page"]')?.textContent).toBe(
      '2'
    );
    expect(
      container.querySelector('[aria-label="Products"]')?.textContent
    ).toBe('Third product,Fourth product');
    expect(onPageChange).toHaveBeenCalledTimes(1);
    expect(onPageChange).toHaveBeenCalledWith(2);
    expect(showError).toHaveBeenCalledTimes(1);
  });
});
