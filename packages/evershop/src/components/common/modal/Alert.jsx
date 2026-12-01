import { Button } from '@components/common/ui/Button.js';
import { useAsyncAction } from '@components/common/ui/hooks/useAsyncAction.js';
import PropTypes from 'prop-types';
import React, { useReducer } from 'react';
import ReactDOM from 'react-dom';

import './Alert.scss';
import { Card } from '@components/common/ui/Card';
import {
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle
} from '@components/common/ui/Card.js';

const AlertContext = React.createContext();
export const useAlertContext = () => React.useContext(AlertContext);

function reducer(state, action) {
  switch (action.type) {
    case 'close':
      return { ...state, showing: false, closing: false };
    case 'closing':
      return { ...state, showing: true, closing: true };
    case 'open':
      return { ...state, showing: true, closing: false };
    default:
      throw new Error();
  }
}

const isPlainObject = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !React.isValidElement(value) &&
  (Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null);

/**
 * Merges `data` into `target` the way `assign` (lib/util/assign) did for the
 * `update` action, without touching either: arrays are joined, plain objects
 * are merged key by key into new objects, anything else (a React element, a
 * class instance such as a react-hook-form `form`) replaces the old value.
 */
function merge(target, data) {
  const result = { ...target };
  Object.keys(data).forEach((key) => {
    const current = target[key];
    const next = data[key];
    if (Array.isArray(current) && Array.isArray(next)) {
      result[key] = current.concat(next);
    } else if (isPlainObject(current) && isPlainObject(next)) {
      result[key] = merge(current, next);
    } else {
      result[key] = next;
    }
  });
  return result;
}

/**
 * What the dialog shows. It is its callers': React elements, click handlers
 * and whatever those elements hold, such as RefundButton's react-hook-form
 * `form`, which react-hook-form keeps changing. The alert keeps references and
 * never freezes, copies deeply or changes them.
 *
 * It used to run them through immer, which freezes what it stores. React's
 * development build freezes elements itself, and immer stops at a frozen
 * object; the production build does not, so immer froze the form through the
 * element's props and opening the Refund dialog (and the attribute group
 * dialog, 2.4 issue list #41) threw "object is not extensible": a blank page.
 * Contract: components/common/modal/tests/unit/alert.test.tsx.
 */
function alertReducer(state, action) {
  switch (action.type) {
    case 'open':
      return { ...action.payload };
    case 'remove':
      return {};
    case 'update':
      return merge(state, action.payload);
    default:
      throw new Error();
  }
}

/**
 * A footer button of the alert. When its `onAction` returns a promise (a
 * bulk delete, a status change), it shows a spinner until the promise
 * settles, and keeps it while the page reloads after a success. The caller's
 * `isLoading` still works for callers that manage it through `dispatchAlert`.
 */
function AlertActionButton({ action }) {
  const [run, running] = useAsyncAction((event) => action.onAction?.(event));
  return (
    <Button
      onClick={run}
      variant={action.variant}
      isLoading={action.isLoading || running}
    >
      {action.title}
    </Button>
  );
}

AlertActionButton.propTypes = {
  action: PropTypes.shape({
    title: PropTypes.node,
    onAction: PropTypes.func,
    variant: PropTypes.string,
    isLoading: PropTypes.bool
  }).isRequired
};

function Alert({ children }) {
  const [alert, dispatchAlert] = useReducer(alertReducer, {});
  const [state, dispatch] = useReducer(reducer, {
    showing: false,
    closing: false
  });

  const openAlert = ({ heading, content, primaryAction, secondaryAction }) => {
    dispatchAlert({
      type: 'open',
      payload: {
        heading,
        content,
        primaryAction,
        secondaryAction
      }
    });
    dispatch({ type: 'open' });
  };

  return (
    <AlertContext.Provider
      value={{
        dispatchAlert,
        openAlert,
        closeAlert: () => dispatch({ type: 'closing' })
      }}
    >
      {children}
      {state.showing === true &&
        ReactDOM.createPortal(
          <div
            className={
              state.closing === false
                ? 'modal-overlay fadeIn'
                : 'modal-overlay fadeOut'
            }
            onAnimationEnd={() => {
              if (state.closing) {
                dispatch({ type: 'close' });
                dispatchAlert({ type: 'remove' });
              }
            }}
          >
            <div
              key={state.key}
              className="modal-wrapper flex self-center justify-center"
              aria-modal
              aria-hidden
              tabIndex={-1}
              role="dialog"
            >
              <div className="modal">
                <Card>
                  {alert.heading && (
                    <CardHeader>
                      <CardTitle>{alert.heading}</CardTitle>
                    </CardHeader>
                  )}
                  <CardContent>{alert.content}</CardContent>
                  {(alert.primaryAction !== undefined ||
                    alert.secondaryAction !== undefined) && (
                    <CardFooter>
                      <div className="flex justify-end space-x-2 w-full">
                        {alert.primaryAction && (
                          <AlertActionButton action={alert.primaryAction} />
                        )}
                        {alert.secondaryAction && (
                          <AlertActionButton action={alert.secondaryAction} />
                        )}
                      </div>
                    </CardFooter>
                  )}
                </Card>
              </div>
            </div>
          </div>,
          document.body
        )}
    </AlertContext.Provider>
  );
}

Alert.propTypes = {
  children: PropTypes.node.isRequired
};

export { Alert };
