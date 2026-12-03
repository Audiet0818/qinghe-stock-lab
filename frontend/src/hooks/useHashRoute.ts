import { useCallback, useEffect, useState } from 'react';

export type PageKey = 'market' | 'watchlist' | 'data' | 'about';

export interface Route {
  page: PageKey;
  symbol?: string;
}

function parse(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  const [page, arg] = raw.split('/');
  if (page === 'watchlist') return { page: 'watchlist' };
  if (page === 'data') return { page: 'data' };
  if (page === 'about') return { page: 'about' };
  const symbol = arg && /^[A-Za-z0-9.]{1,12}$/.test(arg) ? arg.toUpperCase() : undefined;
  return { page: 'market', symbol };
}

export function useHashRoute() {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash));

  useEffect(() => {
    const onChange = () => setRoute(parse(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = useCallback((next: Route, options?: { replace?: boolean }) => {
    const path =
      next.page === 'market'
        ? '#/market' + (next.symbol ? '/' + next.symbol.toLowerCase() : '')
        : '#/' + next.page;
    if (window.location.hash === path) {
      setRoute(next);
      return;
    }
    if (options?.replace) {
      window.history.replaceState(null, '', path);
      setRoute(next);
    } else {
      window.location.hash = path;
    }
  }, []);

  return { route, navigate };
}
