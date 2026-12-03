import { useCallback, useEffect, useState } from 'react';
import { fetchStock } from '../api';
import type { Mode, RangeKey, StockResponse } from '../types';

export function useStockDetail(symbol: string, range: RangeKey, mode: Mode) {
  const identity = mode + '|' + symbol;
  const [data, setData] = useState<StockResponse | null>(null);
  const [dataIdentity, setDataIdentity] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [settledIdentity, setSettledIdentity] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchStock(symbol, range, mode, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        const history = response.history.filter((point) => Number.isFinite(point.close) && point.close > 0);
        setData({ ...response, history });
        setDataIdentity(identity);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        setError(reason instanceof Error ? reason : new Error('走势数据读取失败'));
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        setSettledIdentity(identity);
        setLoading(false);
      });

    return () => controller.abort();
  }, [identity, mode, symbol, range, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return {
    data: dataIdentity === identity ? data : null,
    loading: loading || settledIdentity !== identity,
    error: settledIdentity === identity ? error : null,
    reload,
  };
}
