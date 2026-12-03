import { useCallback, useEffect, useState } from 'react';
import { fetchStocks } from '../api';
import type { Mode, StocksResponse } from '../types';

export function useCatalog(mode: Mode) {
  const [data, setData] = useState<StocksResponse | null>(null);
  const [dataMode, setDataMode] = useState<Mode | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [settled, setSettled] = useState<Mode | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchStocks('', mode, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setData(response);
        setDataMode(mode);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        setError(reason instanceof Error ? reason : new Error('行情数据读取失败'));
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        setSettled(mode);
        setLoading(false);
      });
    return () => controller.abort();
  }, [mode, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  const active = dataMode === mode && settled === mode;
  return {
    data: active ? data : null,
    loading: loading || settled !== mode,
    error: settled === mode ? error : null,
    reload,
  };
}
