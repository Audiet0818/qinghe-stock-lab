import type {
  DataStatus,
  FactorFilter,
  HealthResponse,
  IntelCategory,
  IntelCollectResponse,
  IntelJobsResponse,
  IntelResponse,
  IntelSort,
  IntelStatus,
  JobsResponse,
  Mode,
  SentimentFilter,
  QuantIntradayResponse,
  QuantResponse,
  RangeKey,
  RefreshResponse,
  StockResponse,
  StocksResponse,
} from './types';

const BASE = '/api';

export class ApiError extends Error {
  code: string;
  status: number;

  constructor(message: string, code = 'NETWORK_ERROR', status = 0) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

interface RequestOptions {
  signal?: AbortSignal;
  method?: 'GET' | 'POST';
  body?: unknown;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      signal: options.signal,
      method: options.method ?? 'GET',
      headers: options.body === undefined
        ? { Accept: 'application/json' }
        : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError('数据接口暂时没有响应，请稍后重试', 'NETWORK_ERROR', 0);
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const body = payload as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(
      body?.error?.message || '数据读取失败，请稍后重试',
      body?.error?.code || 'HTTP_' + response.status,
      response.status,
    );
  }

  return payload as T;
}

export function fetchHealth(mode: Mode, signal?: AbortSignal) {
  return request<HealthResponse>('/health?mode=' + mode, { signal });
}

export function fetchStocks(query: string, mode: Mode, signal?: AbortSignal) {
  const params = new URLSearchParams();
  const trimmed = query.trim();
  if (trimmed) params.set('query', trimmed);
  params.set('mode', mode);
  return request<StocksResponse>('/stocks?' + params.toString(), { signal });
}

export function fetchStock(symbol: string, range: RangeKey, mode: Mode, signal?: AbortSignal) {
  const params = new URLSearchParams();
  params.set('range', range);
  params.set('mode', mode);
  return request<StockResponse>(`/stocks/${encodeURIComponent(symbol)}?${params.toString()}`, { signal });
}

export function fetchDataStatus(signal?: AbortSignal) {
  return request<DataStatus>('/data/status', { signal });
}

export function fetchDataJobs(limit = 20, signal?: AbortSignal) {
  return request<JobsResponse>('/data/jobs?limit=' + limit, { signal });
}

export function triggerRefresh(symbols?: string[], signal?: AbortSignal) {
  return request<RefreshResponse>('/data/refresh', {
    signal,
    method: 'POST',
    body: symbols && symbols.length ? { symbols } : {},
  });
}

export interface IntelQueryOptions {
  q?: string;
  category?: IntelCategory;
  sentiment?: SentimentFilter;
  factor?: FactorFilter;
  sort?: IntelSort;
  refresh?: boolean;
  limit?: number;
}

export function fetchIntel(options: IntelQueryOptions = {}, signal?: AbortSignal) {
  const params = new URLSearchParams();
  const query = options.q?.trim();
  if (query) params.set('q', query);
  if (options.category) params.set('category', options.category);
  if (options.sentiment && options.sentiment !== 'all') params.set('sentiment', options.sentiment);
  if (options.factor && options.factor !== 'all') params.set('factor', options.factor);
  if (options.sort) params.set('sort', options.sort);
  if (options.refresh) params.set('refresh', '1');
  if (options.limit) params.set('limit', String(options.limit));
  const suffix = params.toString();
  return request<IntelResponse>('/intel' + (suffix ? '?' + suffix : ''), { signal });
}

export function fetchIntelRadar(options: { limit?: number; refresh?: boolean } = {}, signal?: AbortSignal) {
  const params = new URLSearchParams();
  if (options.limit) params.set('limit', String(options.limit));
  if (options.refresh) params.set('refresh', '1');
  const suffix = params.toString();
  return request<IntelResponse>('/intel/radar' + (suffix ? '?' + suffix : ''), { signal });
}

export function fetchIntelStatus(signal?: AbortSignal) {
  return request<IntelStatus>('/intel/status', { signal });
}

export function fetchIntelJobs(limit = 20, signal?: AbortSignal) {
  return request<IntelJobsResponse>('/intel/jobs?limit=' + limit, { signal });
}

export function triggerIntelCollect(body: { query?: string; symbols?: string[] } = {}, signal?: AbortSignal) {
  return request<IntelCollectResponse>('/intel/collect', {
    signal,
    method: 'POST',
    body,
  });
}
/** 量化日K + 指标 + 对比基准 + 资金流；range 必须原样传给后端（含 1W=5 根）。 */
export function fetchQuant(symbol: string, range: RangeKey, signal?: AbortSignal) {
  const params = new URLSearchParams();
  params.set('range', range);
  return request<QuantResponse>('/quant/' + encodeURIComponent(symbol) + '?' + params.toString(), { signal });
}

export function fetchQuantIntraday(symbol: string, signal?: AbortSignal) {
  return request<QuantIntradayResponse>('/quant/' + encodeURIComponent(symbol) + '/intraday', { signal });
}
