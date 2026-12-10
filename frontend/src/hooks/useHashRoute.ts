import { useCallback, useEffect, useState } from 'react';

export type PageKey = 'market' | 'watchlist' | 'intel' | 'data' | 'about';

export interface Route {
  page: PageKey;
  symbol?: string;
  query?: string;
}

function decodeQuery(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parse(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  const slash = raw.indexOf('/');
  const page = slash >= 0 ? raw.slice(0, slash) : raw;
  const arg = slash >= 0 ? raw.slice(slash + 1) : '';

  if (page === 'watchlist') return { page: 'watchlist' };
  if (page === 'data') return { page: 'data' };
  if (page === 'about') return { page: 'about' };
  if (page === 'intel') return { page: 'intel', query: arg ? decodeQuery(arg) : undefined };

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
    let path = '#/' + next.page;
    if (next.page === 'market') {
      path = '#/market' + (next.symbol ? '/' + next.symbol.toLowerCase() : '');
    } else if (next.page === 'intel' && next.query) {
      path = '#/intel/' + encodeURIComponent(next.query);
    }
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
