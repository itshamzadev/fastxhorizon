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
  const latest = React.useRef(0);
  const run = React.useCallback(() => {
    // Only the newest request may update the screen (fast filter or page changes).
    latest.current += 1;
    const request = latest.current;
    const update = next => { if (request === latest.current) setState(next); };
    setState(s => ({ ...s, loading: true }));
    return Promise.resolve().then(loader)
      .then(data => update({ data, error: '', loading: false }))
      .catch(err => update({ data: null, error: err?.response?.data?.message || 'Could not load this page.', loading: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  React.useEffect(() => { run(); }, [run]);
  return { ...state, reload: run };
}
