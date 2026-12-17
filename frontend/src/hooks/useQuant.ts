import { useCallback, useEffect, useState } from 'react';
import { fetchQuant, fetchQuantIntraday } from '../api';
import type { QuantIntradayResponse, QuantResponse, RangeKey } from '../types';

/** 日K/对比共用同一份量化响应；range 直接传后端（1W=5 根），绝不做映射。 */
export function useQuant(symbol: string, range: RangeKey) {
  const identity = symbol + '|' + range;
  const [data, setData] = useState<QuantResponse | null>(null);
  const [dataIdentity, setDataIdentity] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [settledIdentity, setSettledIdentity] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchQuant(symbol, range, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setData(response);
        setDataIdentity(identity);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        setError(reason instanceof Error ? reason : new Error('量化数据读取失败'));
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        setSettledIdentity(identity);
        setLoading(false);
      });

    return () => controller.abort();
  }, [identity, range, symbol, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return {
    data: dataIdentity === identity ? data : null,
    loading: loading || settledIdentity !== identity,
    error: settledIdentity === identity ? error : null,
    reload,
  };
}

/** 分时按需读取：只在「分时」视图挂载时请求；每次回到该视图重新拉取最新分时。 */
export function useQuantIntraday(symbol: string) {
  const identity = symbol;
  const [data, setData] = useState<QuantIntradayResponse | null>(null);
  const [dataIdentity, setDataIdentity] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [settledIdentity, setSettledIdentity] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchQuantIntraday(symbol, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setData(response);
        setDataIdentity(identity);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        setError(reason instanceof Error ? reason : new Error('分时数据读取失败'));
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        setSettledIdentity(identity);
        setLoading(false);
      });

    return () => controller.abort();
  }, [identity, symbol, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return {
    data: dataIdentity === identity ? data : null,
    loading: loading || settledIdentity !== identity,
    error: settledIdentity === identity ? error : null,
    reload,
  };
}
