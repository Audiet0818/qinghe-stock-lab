export type Mode = 'live' | 'demo';

export type RangeKey = '1W' | '1M' | '3M' | '1Y';

/** 上游缺失的数值以 null 传入，格式化层统一显示占位符，绝不补 0。 */
export type Numeric = number | null;

export interface StockSummary {
  symbol: string;
  name: string;
  exchange: string;
  sector: string;
  currency: string;
  price: Numeric;
  change: Numeric;
  changePercent: Numeric;
}

export type CacheState = 'hit' | 'miss' | 'stale';

export interface ResponseMeta {
  cache?: CacheState;
  fetchedAt?: string | null;
  provider?: string | null;
}

export interface StocksResponse {
  items: StockSummary[];
  total: number;
  dataSource: string;
  asOf: string | null;
  metadata?: ResponseMeta | null;
}

export interface StockDetail extends StockSummary {
  previousClose: Numeric;
  open: Numeric;
  high: Numeric;
  low: Numeric;
  volume: Numeric;
  marketCap: Numeric;
  description: string;
}

export interface HistoryPoint {
  date: string;
  close: number;
}

export interface StockResponse {
  stock: StockDetail;
  history: HistoryPoint[];
  range: RangeKey;
  dataSource: string;
  asOf: string | null;
  metadata?: ResponseMeta | null;
}

export interface HealthResponse {
  status: string;
  service: string;
  dataSource: string;
  asOf: string | null;
  metadata?: ResponseMeta | null;
}

export interface ApiErrorPayload {
  error?: { code?: string; message?: string };
}

export interface ProviderInfo {
  id: string;
  name: string;
  quoteUrl?: string;
  historyUrl?: string;
}

export interface StorageStatus {
  engine: string;
  persistent: boolean;
  stocks: Numeric;
  quotes: Numeric;
  historyPoints: Numeric;
  jobs: Numeric;
}

export interface CacheStatus {
  quoteTtlSeconds: Numeric;
  historyTtlSeconds: Numeric;
  hits: Numeric;
  misses: Numeric;
  /** 0..1 的比例，展示时乘 100。 */
  hitRate: Numeric;
}

export interface SchedulerStatus {
  enabled: boolean;
  intervalSeconds: Numeric;
  nextRunAt: string | null;
  isRunning: boolean;
}

export interface DataStatus {
  provider?: ProviderInfo | null;
  storage?: StorageStatus | null;
  cache?: CacheStatus | null;
  scheduler?: SchedulerStatus | null;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  observedAt: string | null;
}

export type JobType = 'manual' | 'scheduled' | 'startup' | 'on-demand';

export type JobStatus = 'queued' | 'running' | 'success' | 'partial' | 'failed';

export interface Job {
  id: string;
  type: JobType;
  status: JobStatus;
  startedAt: string;
  finishedAt: string | null;
  requestedSymbols: string[];
  successCount: Numeric;
  failureCount: Numeric;
  quoteCount: Numeric;
  historyCount: Numeric;
  durationMs: Numeric;
  error: string | null;
}

export interface JobsResponse {
  items: Job[];
  total: number;
}

export interface RefreshResponse {
  job: Job;
}

export const MODES: Mode[] = ['live', 'demo'];

export const MODE_LABEL: Record<Mode, string> = {
  live: '真实行情',
  demo: '演示样本',
};

export const MODE_SHORT: Record<Mode, string> = {
  live: '真实',
  demo: '演示',
};

export const MODE_SOURCE: Record<Mode, string> = {
  live: '腾讯财经',
  demo: '演示样本',
};

export const JOB_TYPE_LABEL: Record<JobType, string> = {
  manual: '手动采集',
  scheduled: '定时采集',
  startup: '启动预热',
  'on-demand': '按需采集',
};

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  queued: '等待采集',
  running: '进行中',
  success: '成功',
  partial: '部分成功',
  failed: '失败',
};

export const RANGES: RangeKey[] = ['1W', '1M', '3M', '1Y'];

export const RANGE_LABEL: Record<RangeKey, string> = {
  '1W': '近一周',
  '1M': '近一月',
  '3M': '近三月',
  '1Y': '近一年',
};

/** 场外情报分类；all 仅用于筛选。 */
export type IntelCategory = 'all' | 'news' | 'announcement' | 'report';
export type IntelItemCategory = Exclude<IntelCategory, 'all'>;
export type IntelSort = 'heat' | 'relevance' | 'time';

export interface IntelItem {
  id: string;
  symbol?: string | null;
  stockName?: string | null;
  category: IntelItemCategory;
  source: string;
  sourceName: string;
  mergedSources?: string[];
  title: string;
  rawTitle: string;
  summary: string;
  rawSummary: string;
  publishedAt?: string | null;
  rawPublishedAt?: string | null;
  url?: string | null;
  mediaName?: string | null;
  author?: string | null;
  rating?: string | null;
  cleaningRules?: string[];
  relevanceScore?: Numeric;
  heatScore?: Numeric;
  fetchedAt?: string | null;
}

export interface IntelSourceStatus {
  id: string;
  name: string;
  category?: IntelItemCategory;
  ok: boolean;
  count?: Numeric;
  durationMs?: Numeric;
  statusCode?: Numeric;
  error?: string | null;
}

export interface IntelStats {
  rawCount?: Numeric;
  cleanedCount?: Numeric;
  dedupedCount?: Numeric;
  storedCount?: Numeric;
  byCategory?: Partial<Record<IntelItemCategory, Numeric>>;
}

export interface IntelResponse {
  query?: string;
  queryType?: 'symbol' | 'keyword' | 'all';
  symbol?: string | null;
  stockName?: string | null;
  category?: IntelCategory;
  sort?: IntelSort;
  items: IntelItem[];
  total?: Numeric;
  stats?: IntelStats | null;
  sourcesStatus?: IntelSourceStatus[];
  metadata?: {
    cache?: CacheState;
    fetchedAt?: string | null;
    ttlSeconds?: Numeric;
  } | null;
}

export interface IntelStatus {
  sources?: IntelSourceStatus[];
  storage?: {
    engine?: string;
    persistent?: boolean;
    totalItems?: Numeric;
    totalQueries?: Numeric;
    totalJobs?: Numeric;
    byCategory?: Partial<Record<IntelItemCategory, Numeric>>;
  } | null;
  cache?: {
    ttlSeconds?: Numeric;
    hits?: Numeric;
    misses?: Numeric;
    hitRate?: Numeric;
  } | null;
  scheduler?: {
    enabled?: boolean;
    intervalSeconds?: Numeric;
    nextRunAt?: string | null;
    isRunning?: boolean;
  } | null;
  lastSuccessAt?: string | null;
  observedAt?: string | null;
}

/** 场外采集任务与行情任务共用状态词；计数按契约可能扩展。 */
export interface IntelJob {
  id: string;
  type: JobType;
  status: JobStatus;
  startedAt: string;
  finishedAt?: string | null;
  query?: string | null;
  requestedSymbols?: string[];
  successCount?: Numeric;
  failureCount?: Numeric;
  rawCount?: Numeric;
  cleanedCount?: Numeric;
  dedupedCount?: Numeric;
  storedCount?: Numeric;
  itemCount?: Numeric;
  newCount?: Numeric;
  symbols?: string[];
  durationMs?: Numeric;
  error?: string | null;
}

export interface IntelJobsResponse {
  items: IntelJob[];
  total?: Numeric;
}

export interface IntelCollectResponse {
  job: IntelJob;
  merged?: Numeric;
  queued?: Numeric;
}

export const INTEL_CATEGORIES: IntelCategory[] = ['all', 'news', 'announcement', 'report'];

export const INTEL_CATEGORY_LABEL: Record<IntelCategory, string> = {
  all: '全部',
  news: '财经新闻',
  announcement: '公司公告',
  report: '研报摘要',
};

export const INTEL_SORT_LABEL: Record<IntelSort, string> = {
  heat: '热度排序',
  relevance: '相关性排序',
  time: '最新发布',
};

/** 清洗规则的中文标签；后端新增规则时回退显示原始规则名。 */
export const CLEANING_RULE_LABEL: Record<string, string> = {
  strip_html: '剥离 HTML 标签',
  decode_entities: '解码 HTML 实体',
  nfkc_whitespace: '全角空白归一',
  remove_boilerplate: '清理冗余前缀',
  trim_company_prefix: '清理公司名前缀',
  normalize_time: '统一时间格式',
};
