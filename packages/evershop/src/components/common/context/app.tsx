import { produce } from 'immer';
import React, { useMemo } from 'react';
import {
  AppContextDispatchValue,
  AppStateContextValue
} from '../../../types/appContext.js';

const AppStateContext = React.createContext<AppStateContextValue>(
  {} as AppStateContextValue
);
const AppContextDispatch = React.createContext<AppContextDispatchValue>(
  {} as AppContextDispatchValue
);

interface AppProviderProps {
  value: AppStateContextValue;
  children: React.ReactNode;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function AppProvider({ value, children }: AppProviderProps) {
  const [data, setData] = React.useState<AppStateContextValue>(value);
  const [fetching, setFetching] = React.useState<boolean>(false);

  const fetchPageData: AppContextDispatchValue['fetchPageData'] = async (
    url,
    { throwOnError = false } = {}
  ) => {
    setFetching(true);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json'
        }
      });
      if (throwOnError && !response.ok) {
        throw new Error(`Page request failed (HTTP ${response.status})`);
      }

      const dataResponse = await response.json();
      const pageData = dataResponse?.eContext;
      if (
        throwOnError &&
        (dataResponse?.success !== true ||
          !isRecord(pageData) ||
          !isRecord(pageData.graphqlResponse) ||
          !isRecord(pageData.config) ||
          !isRecord(pageData.propsMap) ||
          !Array.isArray(pageData.widgets))
      ) {
        throw new Error('Invalid page data response');
      }

      // Update the entire context using immer
      setData(
        produce(data, (draft) => {
          Object.assign(draft, pageData);
          return draft;
        })
      );
    } catch (error) {
      if (throwOnError) throw error;
    } finally {
      setFetching(false);
    }
  };

  React.useEffect(() => {
    window.onpopstate = async () => {
      // Get the current url
      const url = new URL(window.location.href, window.location.origin);
      url.searchParams.append('ajax', 'true');
      await fetchPageData(url.toString());
    };
  }, []);

  const contextDispatchValue = useMemo<AppContextDispatchValue>(
    () => ({ setData, setFetching, fetchPageData }),
    [setData, setFetching, fetchPageData]
  );

  const contextValue = useMemo<AppStateContextValue>(
    () => ({ ...data, fetching }),
    [data, fetching]
  );
  return (
    <AppContextDispatch.Provider value={contextDispatchValue}>
      <AppStateContext.Provider value={contextValue}>
        {children}
      </AppStateContext.Provider>
    </AppContextDispatch.Provider>
  );
}

export const useAppState = (): AppStateContextValue =>
  React.useContext(AppStateContext);
export const useAppDispatch = (): AppContextDispatchValue =>
  React.useContext(AppContextDispatch);
