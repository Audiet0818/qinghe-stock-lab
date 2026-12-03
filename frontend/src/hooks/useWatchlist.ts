import { useCallback, useEffect, useState } from 'react';
import type { Mode } from '../types';

/** 演示模式沿用阶段 1 的 key，既有收藏不丢失；真实模式独立保存。 */
const DEMO_KEY = 'qinghe.watchlist.v1';
const LIVE_KEY = 'qinghe.watchlist.live.v1';

function keyOf(mode: Mode) {
  return mode === 'demo' ? DEMO_KEY : LIVE_KEY;
}

function readStorage(key: string, mode: Mode): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const symbols = parsed.filter((item): item is string => typeof item === 'string' && item.length > 0);
    const unique = Array.from(new Set(symbols));
    return mode === 'live' ? unique.filter((symbol) => /^\d{6}$/.test(symbol)) : unique;
  } catch {
    return [];
  }
}

function readAll(): Record<Mode, string[]> {
  return {
    live: readStorage(LIVE_KEY, 'live'),
    demo: readStorage(DEMO_KEY, 'demo'),
  };
}

export function useWatchlist(mode: Mode) {
  const [store, setStore] = useState<Record<Mode, string[]>>(readAll);
  const symbols = store[mode];

  useEffect(() => {
    try {
      window.localStorage.setItem(keyOf(mode), JSON.stringify(store[mode]));
    } catch {
      /* storage unavailable — state still works for this session */
    }
  }, [mode, store]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === LIVE_KEY || event.key === DEMO_KEY) setStore(readAll());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const isWatched = useCallback((symbol: string) => symbols.includes(symbol), [symbols]);

  const toggle = useCallback(
    (symbol: string) => {
      const exists = store[mode].includes(symbol);
      setStore((current) => {
        const list = current[mode];
        const next = list.includes(symbol) ? list.filter((item) => item !== symbol) : [symbol, ...list];
        return { ...current, [mode]: next };
      });
      return !exists;
    },
    [mode, store],
  );

  const remove = useCallback(
    (symbol: string) => {
      setStore((current) => ({ ...current, [mode]: current[mode].filter((item) => item !== symbol) }));
    },
    [mode],
  );

  return { symbols, isWatched, toggle, remove };
}
