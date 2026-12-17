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
export type IntelCategory = 'all' | 'news' | 'announcement' | 'report' | 'flash' | 'social';
export type IntelItemCategory = Exclude<IntelCategory, 'all'>;
export type IntelSort = 'heat' | 'relevance' | 'time' | 'sentiment_abs';

/** 情感极性；mixed 表示多空分歧。 */
export type SentimentLabel = 'bullish' | 'bearish' | 'neutral' | 'mixed';
export type SentimentFilter = 'all' | SentimentLabel;

/** 六大特殊场外因素。 */
export type SignalFactorId =
  | 'geopolitics'
  | 'macro_policy'
  | 'industry_event'
  | 'commodity_fx'
  | 'social_sentiment'
  | 'governance_reg';
export type FactorFilter = 'all' | SignalFactorId;

export interface SignalFactor {
  id: SignalFactorId;
  name: string;
  description?: string;
  count?: Numeric;
  avgScore?: Numeric;
}

export interface SentimentSignal {
  term: string;
  polarity?: SentimentLabel;
  weight?: Numeric;
  factor?: SignalFactorId | string;
  negated?: boolean;
}

export interface TransmissionInfo {
  trigger?: string;
  sectors?: string[];
  symbols?: string[];
  direction?: SentimentLabel;
  impact?: string;
}

export interface SentimentInfo {
  score?: Numeric;
  label?: SentimentLabel;
  confidence?: Numeric;
  intensity?: string;
  factors?: string[];
  entities?: string[];
  signals?: SentimentSignal[];
  transmission?: TransmissionInfo[];
}

export interface SentimentCounts {
  bullish?: Numeric;
  bearish?: Numeric;
  neutral?: Numeric;
  mixed?: Numeric;
}

export interface SentimentDistribution extends SentimentCounts {
  bullishRatio?: Numeric;
  bearishRatio?: Numeric;
}

export interface SentimentSummary {
  overallScore?: Numeric;
  overallLabel?: SentimentLabel;
  counts?: SentimentCounts;
  bullishRatio?: Numeric;
  bearishRatio?: Numeric;
  factorBreakdown?: SignalFactor[];
  topSignals?: IntelItem[];
}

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
  sentiment?: SentimentInfo | null;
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
  sentiment?: SentimentFilter;
  factor?: FactorFilter;
  sort?: IntelSort;
  items: IntelItem[];
  total?: Numeric;
  stats?: IntelStats | null;
  sentimentSummary?: SentimentSummary | null;
  sourcesStatus?: IntelSourceStatus[];
  metadata?: {
    cache?: CacheState;
    fetchedAt?: string | null;
    ttlSeconds?: Numeric;
  } | null;
}

export interface IntelStatus {
  sources?: IntelSourceStatus[];
  factors?: SignalFactor[];
  sentimentDistribution?: SentimentDistribution | null;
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

export const INTEL_CATEGORIES: IntelCategory[] = ['all', 'news', 'flash', 'social', 'announcement', 'report'];

export const INTEL_CATEGORY_LABEL: Record<IntelCategory, string> = {
  all: '全部',
  news: '财经新闻',
  flash: '7×24快讯',
  social: '股吧舆情',
  announcement: '公司公告',
  report: '研报摘要',
};

export const INTEL_SORT_LABEL: Record<IntelSort, string> = {
  heat: '热度排序',
  relevance: '相关性排序',
  time: '最新发布',
  sentiment_abs: '信号强度排序',
};

export const SENTIMENT_LABEL: Record<SentimentLabel, string> = {
  bullish: '偏多',
  bearish: '偏空',
  neutral: '中性',
  mixed: '分歧',
};

export const SENTIMENT_FILTERS: SentimentFilter[] = ['all', 'bullish', 'bearish', 'mixed', 'neutral'];

export const SENTIMENT_FILTER_LABEL: Record<SentimentFilter, string> = {
  all: '全部情感',
  bullish: '偏多',
  bearish: '偏空',
  mixed: '分歧',
  neutral: '中性',
};

export const SIGNAL_FACTORS: SignalFactor[] = [
  { id: 'geopolitics', name: '政要与地缘', description: '政要表态、关税、制裁、出口管制与地缘冲突' },
  { id: 'macro_policy', name: '宏观与央行', description: '美联储、利率、CPI、非农与国内货币政策' },
  { id: 'industry_event', name: '产业链事件', description: '科技巨头、算力芯片、订单、产能与新品' },
  { id: 'commodity_fx', name: '大宗与外盘', description: '原油、黄金、锂铜、汇率与海外股指' },
  { id: 'social_sentiment', name: '股吧与舆情', description: '股吧热议、散户情绪、多空投票与分歧讨论' },
  { id: 'governance_reg', name: '治理与监管', description: '监管问询、诉讼、高管变动、回购与增减持' },
];

export const SIGNAL_FACTOR_LABEL: Record<SignalFactorId, string> = {
  geopolitics: '政要与地缘',
  macro_policy: '宏观与央行',
  industry_event: '产业链事件',
  commodity_fx: '大宗与外盘',
  social_sentiment: '股吧与舆情',
  governance_reg: '治理与监管',
};

export const FACTOR_FILTERS: FactorFilter[] = [
  'all',
  'geopolitics',
  'macro_policy',
  'industry_event',
  'commodity_fx',
  'social_sentiment',
  'governance_reg',
];

/** 清洗规则的中文标签；后端新增规则时回退显示原始规则名。 */
export const CLEANING_RULE_LABEL: Record<string, string> = {
  strip_html: '剥离 HTML 标签',
  decode_entities: '解码 HTML 实体',
  nfkc_whitespace: '全角空白归一',
  remove_boilerplate: '清理冗余前缀',
  trim_company_prefix: '清理公司名前缀',
  normalize_time: '统一时间格式',
};

/** ---------------- 量化看板（真实接口 /api/quant） ---------------- */

export interface QuantCandle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** 指标与 candles 等长：窗口前预热使可见区间通常有值；不足周期或上游缺失时为 null。 */
export interface QuantMacd {
  dif: Numeric[];
  dea: Numeric[];
  histogram: Numeric[];
}

export interface QuantBoll {
  middle: Numeric[];
  upper: Numeric[];
  lower: Numeric[];
}

export interface QuantIndicators {
  ma5: Numeric[];
  ma20: Numeric[];
  ma60: Numeric[];
  volumeMa5: Numeric[];
  volumeMa20: Numeric[];
  macd: QuantMacd;
  rsi14: Numeric[];
  boll: QuantBoll;
}

export interface QuantSignal {
  date: string;
  type: string;
  direction: string;
  value: Numeric;
  label: string;
}

export interface QuantBenchmarkPoint {
  date: string;
  /** 可见窗口首个共同交易日 = 0 的累计收益（%）。 */
  stock: Numeric;
  index: Numeric;
  relative: Numeric;
}

export interface QuantBenchmark {
  symbol: string;
  name: string;
  points: QuantBenchmarkPoint[];
}

export interface QuantFundFlowPoint {
  date: string;
  /** 主力净流入，单位元；上游缺失为 null，展示层必须保留占位符而非补 0。 */
  mainNet: Numeric;
  smallNet: Numeric;
  mediumNet: Numeric;
  largeNet: Numeric;
  superLargeNet: Numeric;
}

export interface QuantFundFlow {
  provider: string;
  status: 'ok' | 'unavailable' | string;
  points: QuantFundFlowPoint[];
}

export interface QuantMetadata {
  dailyProvider?: string;
  benchmarkProvider?: string;
  volumeUnit?: string;
  priceUnit?: string;
  warmupBars?: number;
  cache?: Record<string, unknown>;
}

/** provider 返回的量化身份信息：只有代码、名称、交易所、板块与币种，不含行情报价字段。 */
export type QuantStock = Pick<StockSummary, 'symbol' | 'name' | 'exchange' | 'sector' | 'currency'>;

export interface QuantResponse {
  symbol: string;
  stock: QuantStock;
  range: RangeKey;
  adjustment: string;
  asOf: string | null;
  fetchedAt: string | null;
  candles: QuantCandle[];
  indicators: QuantIndicators;
  signals: QuantSignal[];
  benchmark: QuantBenchmark;
  fundFlow: QuantFundFlow;
  metadata?: QuantMetadata | null;
}

export interface QuantIntradayPoint {
  /** 业务时间 HH:mm（东八区交易所时钟），不走本地时区换算。 */
  time: string;
  price: Numeric;
  cumulativeVolume: Numeric;
  cumulativeAmount: Numeric;
  volume: Numeric;
  amount: Numeric;
  averagePrice: Numeric;
}

export interface QuantIntradayMetadata {
  provider?: string;
  volumeUnit?: string;
  amountUnit?: string;
  cache?: Record<string, unknown>;
}

export interface QuantIntradayResponse {
  symbol: string;
  stock: QuantStock;
  /** 后端返回 YYYY-MM-DD 业务日；展示时按字符串处理，不经过 Date 时区换算（兼容旧 YYYYMMDD 输入）。 */
  date: string;
  previousClose: Numeric;
  points: QuantIntradayPoint[];
  asOf: string | null;
  fetchedAt: string | null;
  metadata?: QuantIntradayMetadata | null;
}