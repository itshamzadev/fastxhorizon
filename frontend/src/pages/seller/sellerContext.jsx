import React from 'react';

export const SellerContext = React.createContext({ me: null, reload: () => {} });
export const useSeller = () => React.useContext(SellerContext);

export function PageHead({ title, subtitle, children }) {
  return (
    <div className="fx-seller__head">
      <div><h1>{title}</h1>{subtitle && <p className="fx-seller__subtitle">{subtitle}</p>}</div>
      {children && <div className="fx-mp-actions" style={{ marginTop: 0 }}>{children}</div>}
    </div>
  );
}

/** Small data loader: { data, error, loading, reload }. */
export function useLoad(loader, deps = []) {
  const [state, setState] = React.useState({ data: null, error: '', loading: true });
  const run = React.useCallback(() => {
    setState(s => ({ ...s, loading: true }));
    return Promise.resolve().then(loader)
      .then(data => setState({ data, error: '', loading: false }))
      .catch(err => setState({ data: null, error: err?.response?.data?.message || 'Could not load this page.', loading: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  React.useEffect(() => { run(); }, [run]);
  return { ...state, reload: run };
}
