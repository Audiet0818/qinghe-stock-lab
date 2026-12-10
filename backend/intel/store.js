/**
 * 场外信息 SQLite 存储（node:sqlite DatabaseSync）。
 *
 * 与 live 行情共享同一个数据库文件（默认 stock-material/data/qinghe.sqlite），
 * 但使用独立的 intel_items / intel_queries / intel_jobs 三张表。
 * 文件库开启 WAL 与 busy_timeout，测试可传 ':memory:'。
 */
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { resolveLiveConfig } from '../live/config.js';

const CATEGORIES = ['news', 'announcement', 'report', 'flash', 'social'];
const SENTIMENT_LABELS = ['bullish', 'bearish', 'neutral', 'mixed'];
const SCHEMA_VERSION = '2';

const SCHEMA_SQL = [
  'CREATE TABLE IF NOT EXISTS intel_items (',
  'id TEXT PRIMARY KEY, dedupe_key TEXT NOT NULL UNIQUE, external_id TEXT, source TEXT NOT NULL,',
  'source_name TEXT, category TEXT NOT NULL, symbol TEXT, stock_name TEXT, title TEXT NOT NULL,',
  'summary TEXT, raw_title TEXT, raw_summary TEXT, published_at TEXT, raw_published_at TEXT,',
  'url TEXT, media_name TEXT, author TEXT, rating TEXT,',
  "cleaning_rules TEXT NOT NULL DEFAULT '[]', merged_sources TEXT NOT NULL DEFAULT '[]',",
  "query_keys TEXT NOT NULL DEFAULT '[]', relevance_score REAL NOT NULL DEFAULT 0,",
  'heat_score REAL NOT NULL DEFAULT 0, fetched_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,',
  "sentiment_json TEXT NOT NULL DEFAULT '{}', sentiment_score REAL NOT NULL DEFAULT 0,",
  "sentiment_label TEXT NOT NULL DEFAULT 'neutral', factors_json TEXT NOT NULL DEFAULT '[]'",
  ');',
  'CREATE INDEX IF NOT EXISTS idx_intel_items_symbol ON intel_items(symbol);',
  'CREATE INDEX IF NOT EXISTS idx_intel_items_category ON intel_items(category);',
  'CREATE INDEX IF NOT EXISTS idx_intel_items_heat ON intel_items(heat_score DESC);',
  'CREATE INDEX IF NOT EXISTS idx_intel_items_relevance ON intel_items(relevance_score DESC);',
  'CREATE INDEX IF NOT EXISTS idx_intel_items_published ON intel_items(published_at DESC);',
  'CREATE TABLE IF NOT EXISTS intel_queries (',
  'query_key TEXT PRIMARY KEY, query TEXT NOT NULL, query_type TEXT NOT NULL, symbol TEXT,',
  'stock_name TEXT, fetched_at TEXT NOT NULL,',
  "sources_status TEXT NOT NULL DEFAULT '[]', stats_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL",
  ');',
  'CREATE INDEX IF NOT EXISTS idx_intel_queries_fetched ON intel_queries(fetched_at DESC);',
  'CREATE TABLE IF NOT EXISTS intel_jobs (',
  'id TEXT PRIMARY KEY, type TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL,',
  'finished_at TEXT, query TEXT,',
  "symbols TEXT NOT NULL DEFAULT '[]', success_count INTEGER NOT NULL DEFAULT 0,",
  'failure_count INTEGER NOT NULL DEFAULT 0, item_count INTEGER NOT NULL DEFAULT 0,',
  'new_count INTEGER NOT NULL DEFAULT 0, duration_ms INTEGER, error TEXT,',
  "stats_json TEXT NOT NULL DEFAULT '{}'",
  ');',
  'CREATE INDEX IF NOT EXISTS idx_intel_jobs_started ON intel_jobs(started_at DESC);',
].join(' ');

const ITEM_UPSERT = [
  'INSERT INTO intel_items (',
  'id, dedupe_key, external_id, source, source_name, category, symbol, stock_name,',
  'title, summary, raw_title, raw_summary, published_at, raw_published_at,',
  'url, media_name, author, rating, cleaning_rules, merged_sources, query_keys,',
  'relevance_score, heat_score, sentiment_json, sentiment_score, sentiment_label, factors_json,',
  'fetched_at, created_at, updated_at',
  ') VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  'ON CONFLICT(dedupe_key) DO UPDATE SET',
  'external_id = excluded.external_id, source = excluded.source,',
  'source_name = excluded.source_name, category = excluded.category,',
  'symbol = excluded.symbol, stock_name = excluded.stock_name,',
  'title = excluded.title, summary = excluded.summary,',
  'raw_title = excluded.raw_title, raw_summary = excluded.raw_summary,',
  'published_at = excluded.published_at, raw_published_at = excluded.raw_published_at,',
  'url = excluded.url, media_name = excluded.media_name,',
  'author = excluded.author, rating = excluded.rating,',
  'cleaning_rules = excluded.cleaning_rules, merged_sources = excluded.merged_sources,',
  'query_keys = excluded.query_keys, relevance_score = excluded.relevance_score,',
  'heat_score = excluded.heat_score,',
  'sentiment_json = excluded.sentiment_json, sentiment_score = excluded.sentiment_score,',
  'sentiment_label = excluded.sentiment_label, factors_json = excluded.factors_json,',
  'fetched_at = excluded.fetched_at, updated_at = excluded.updated_at',
].join(' ');

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function parseArray(value) {
  try {
    const parsed = JSON.parse(value ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

function parseObject(value, fallback = {}) {
  try {
    const parsed = JSON.parse(value ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function toNullable(value) {
  return value === undefined ? null : value;
}

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function choose(incoming, existing) {
  if (incoming === undefined || incoming === null) {
    return existing;
  }
  if (typeof incoming === 'string' && incoming.trim() === '') {
    return existing;
  }
  return incoming;
}

function normalizeCategory(value) {
  if (CATEGORIES.includes(value)) {
    return value;
  }
  const source = String(value ?? '');
  if (source.includes('report')) {
    return 'report';
  }
  if (source.includes('flash')) {
    return 'flash';
  }
  if (source.includes('guba') || source.includes('social')) {
    return 'social';
  }
  if (source.includes('ann')) {
    return 'announcement';
  }
  return 'news';
}

function clamp(value, min, max, fallback = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, number));
}

function stringArray(value) {
  return Array.isArray(value) ? value.filter((entry) => typeof entry === 'string' && entry !== '') : [];
}

function defaultSentiment() {
  return {
    score: 0,
    label: 'neutral',
    confidence: 0,
    intensity: 'low',
    factors: [],
    entities: [],
    signals: [],
    transmission: [],
  };
}

function normalizeSentiment(value, fallback = defaultSentiment()) {
  const previous = fallback && typeof fallback === 'object' ? fallback : defaultSentiment();
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const score = clamp(source.score, -100, 100, clamp(previous.score, -100, 100, 0));
  const label = SENTIMENT_LABELS.includes(source.label)
    ? source.label
    : (SENTIMENT_LABELS.includes(previous.label) ? previous.label : 'neutral');
  const intensity = ['low', 'medium', 'high'].includes(source.intensity)
    ? source.intensity
    : (['low', 'medium', 'high'].includes(previous.intensity) ? previous.intensity : 'low');
  const factors = Array.isArray(source.factors) ? stringArray(source.factors) : stringArray(previous.factors);
  const entities = Array.isArray(source.entities) ? stringArray(source.entities) : stringArray(previous.entities);
  const signals = Array.isArray(source.signals)
    ? source.signals.filter((entry) => entry && typeof entry === 'object')
    : (Array.isArray(previous.signals) ? previous.signals : []);
  const transmission = Array.isArray(source.transmission)
    ? source.transmission.filter((entry) => entry && typeof entry === 'object')
    : (Array.isArray(previous.transmission) ? previous.transmission : []);
  return {
    score,
    label,
    confidence: clamp(source.confidence, 0, 100, clamp(previous.confidence, 0, 100, 0)),
    intensity,
    factors,
    entities,
    signals,
    transmission,
  };
}

function parseSentiment(row) {
  const raw = parseObject(row?.sentiment_json, {});
  const fallback = {
    ...defaultSentiment(),
    score: finite(row?.sentiment_score, 0),
    label: SENTIMENT_LABELS.includes(row?.sentiment_label) ? row.sentiment_label : 'neutral',
    factors: parseArray(row?.factors_json),
  };
  return normalizeSentiment(raw, fallback);
}

function ensureSentimentColumns(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(intel_items)').all().map((row) => row.name));
  const additions = [
    ['sentiment_json', "TEXT NOT NULL DEFAULT '{}'"],
    ['sentiment_score', 'REAL NOT NULL DEFAULT 0'],
    ['sentiment_label', "TEXT NOT NULL DEFAULT 'neutral'"],
    ['factors_json', "TEXT NOT NULL DEFAULT '[]'"],
  ];
  for (const [name, definition] of additions) {
    if (!columns.has(name)) {
      db.exec(`ALTER TABLE intel_items ADD COLUMN ${name} ${definition}`);
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_intel_items_sentiment ON intel_items(sentiment_label)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_intel_items_sentiment_score ON intel_items(sentiment_score)');
}

function mapItem(row) {
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    externalId: row.external_id ?? null,
    symbol: row.symbol ?? null,
    stockName: row.stock_name ?? null,
    category: row.category,
    source: row.source,
    sourceName: row.source_name ?? row.source,
    mergedSources: parseArray(row.merged_sources),
    title: row.title,
    rawTitle: row.raw_title ?? row.title,
    summary: row.summary ?? '',
    rawSummary: row.raw_summary ?? '',
    publishedAt: row.published_at ?? null,
    rawPublishedAt: row.raw_published_at ?? null,
    url: row.url ?? null,
    mediaName: row.media_name ?? null,
    author: row.author ?? null,
    rating: row.rating ?? null,
    cleaningRules: parseArray(row.cleaning_rules),
    relevanceScore: row.relevance_score ?? 0,
    heatScore: row.heat_score ?? 0,
    sentiment: parseSentiment(row),
    fetchedAt: row.fetched_at,
  };
}

function mapJob(row) {
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at ?? null,
    query: row.query ?? null,
    symbols: parseArray(row.symbols),
    successCount: row.success_count ?? 0,
    failureCount: row.failure_count ?? 0,
    itemCount: row.item_count ?? 0,
    newCount: row.new_count ?? 0,
    durationMs: row.duration_ms ?? null,
    error: row.error ?? null,
    stats: parseObject(row.stats_json, {}),
  };
}

function mapCache(row) {
  if (!row) {
    return null;
  }
  let sourcesStatus = [];
  try {
    const parsed = JSON.parse(row.sources_status ?? '[]');
    sourcesStatus = Array.isArray(parsed) ? parsed : [];
  } catch {
    sourcesStatus = [];
  }
  return {
    queryKey: row.query_key,
    query: row.query,
    queryType: row.query_type,
    symbol: row.symbol ?? null,
    stockName: row.stock_name ?? null,
    fetchedAt: row.fetched_at,
    sourcesStatus,
    stats: parseObject(row.stats_json, {}),
    updatedAt: row.updated_at,
  };
}

export function openIntelStore(options = {}) {
  const liveDefaults = resolveLiveConfig({ dbPath: options.file, persistent: options.persistent });
  const file = options.file ?? liveDefaults.dbPath;
  const persistent = options.persistent ?? (file !== ':memory:' && liveDefaults.persistent);

  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }

  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 3000');
  if (file !== ':memory:') {
    db.prepare('PRAGMA journal_mode = WAL').get();
    db.exec('PRAGMA synchronous = NORMAL');
  }
  db.exec(SCHEMA_SQL);
  ensureSentimentColumns(db);

  const statements = new Map();
  function stmt(sql) {
    let statement = statements.get(sql);
    if (!statement) {
      statement = db.prepare(sql);
      statements.set(sql, statement);
    }
    return statement;
  }

  let transactionDepth = 0;
  function transaction(fn) {
    if (transactionDepth > 0) {
      return fn();
    }
    db.exec('BEGIN IMMEDIATE');
    transactionDepth += 1;
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // 保留原始错误。
      }
      throw error;
    } finally {
      transactionDepth -= 1;
    }
  }

  let closed = false;
  function ensureOpen() {
    if (closed) {
      throw new Error('intel SQLite store 已关闭');
    }
  }

  function buildFilters({ query, symbol, category, sentiment, factor } = {}) {
    const where = [];
    const params = [];
    if (typeof query === 'string' && query !== '') {
      where.push('EXISTS (SELECT 1 FROM json_each(intel_items.query_keys) AS qk WHERE qk.value = ?)');
      params.push(query);
    }
    if (typeof symbol === 'string' && symbol !== '') {
      where.push('intel_items.symbol = ?');
      params.push(symbol);
    }
    if (typeof category === 'string' && category !== '' && category !== 'all') {
      where.push('intel_items.category = ?');
      params.push(category);
    }
    if (typeof sentiment === 'string' && sentiment !== '' && sentiment !== 'all') {
      where.push('intel_items.sentiment_label = ?');
      params.push(sentiment);
    }
    if (typeof factor === 'string' && factor !== '' && factor !== 'all') {
      where.push('EXISTS (SELECT 1 FROM json_each(intel_items.factors_json) AS fj WHERE fj.value = ?)');
      params.push(factor);
    }
    return {
      where: where.length === 0 ? '' : ' WHERE ' + where.join(' AND '),
      params,
    };
  }

  function orderBy(sort) {
    if (sort === 'relevance') {
      return ' ORDER BY intel_items.relevance_score DESC, intel_items.heat_score DESC, intel_items.published_at IS NULL, intel_items.published_at DESC, intel_items.id ASC';
    }
    if (sort === 'time') {
      return ' ORDER BY intel_items.published_at IS NULL, intel_items.published_at DESC, intel_items.heat_score DESC, intel_items.id ASC';
    }
    if (sort === 'sentiment_abs') {
      return ' ORDER BY ABS(intel_items.sentiment_score) DESC, intel_items.heat_score DESC, intel_items.published_at IS NULL, intel_items.published_at DESC, intel_items.id ASC';
    }
    return ' ORDER BY intel_items.heat_score DESC, intel_items.published_at IS NULL, intel_items.published_at DESC, intel_items.id ASC';
  }

  const store = {
    file,
    persistent,

    upsertItems(items, options = {}) {
      ensureOpen();
      const list = Array.isArray(items) ? items : [];
      const queryKey = typeof options.queryKey === 'string' ? options.queryKey : null;
      const fetchTime = options.fetchedAt ?? new Date().toISOString();
      const nowIso = options.now ?? new Date().toISOString();
      const clean = list.filter((item) => item && typeof item.title === 'string' && item.title.trim() !== '');
      if (clean.length === 0) {
        return 0;
      }

      const existingById = stmt('SELECT * FROM intel_items WHERE id = ?');
      const existingByKey = stmt('SELECT * FROM intel_items WHERE dedupe_key = ?');
      const upsert = stmt(ITEM_UPSERT);

      transaction(() => {
        for (const item of clean) {
          const dedupeKey = typeof item.dedupeKey === 'string' && item.dedupeKey !== ''
            ? item.dedupeKey
            : sha256([
              item.source ?? '',
              item.externalId ?? '',
              item.url ?? '',
              item.symbol ?? '',
              item.publishedAt ?? '',
              item.title,
            ].join('|'));
          const incomingId = typeof item.id === 'string' && item.id !== ''
            ? item.id
            : sha256(dedupeKey).slice(0, 24);
          const existing = existingByKey.get(dedupeKey) ?? existingById.get(incomingId);
          const id = existing?.id ?? incomingId;
          const queryKeys = [...new Set([
            ...parseArray(existing?.query_keys),
            ...(queryKey ? [queryKey] : []),
            ...(Array.isArray(item.queryKeys) ? item.queryKeys.filter((entry) => typeof entry === 'string') : []),
          ])];
          const mergedSources = [...new Set([
            ...parseArray(existing?.merged_sources),
            ...(Array.isArray(item.mergedSources) ? item.mergedSources : []),
            ...(typeof item.source === 'string' ? [item.source] : []),
          ])];
          const cleaningRules = [...new Set([
            ...parseArray(existing?.cleaning_rules),
            ...(Array.isArray(item.cleaningRules) ? item.cleaningRules.filter((entry) => typeof entry === 'string') : []),
          ])];
          const source = choose(item.source, existing?.source) ?? 'unknown';
          const category = normalizeCategory(choose(item.category, existing?.category) ?? source);
          const createdAt = existing?.created_at ?? nowIso;
          const sentiment = normalizeSentiment(
            item.sentiment,
            existing ? parseSentiment(existing) : defaultSentiment(),
          );

          upsert.run(
            id,
            dedupeKey,
            toNullable(choose(item.externalId, existing?.external_id)),
            source,
            toNullable(choose(item.sourceName, existing?.source_name)),
            category,
            toNullable(choose(item.symbol, existing?.symbol)),
            toNullable(choose(item.stockName, existing?.stock_name)),
            choose(item.title, existing?.title),
            toNullable(choose(item.summary, existing?.summary)),
            toNullable(choose(item.rawTitle, existing?.raw_title)),
            toNullable(choose(item.rawSummary, existing?.raw_summary)),
            toNullable(choose(item.publishedAt, existing?.published_at)),
            toNullable(choose(item.rawPublishedAt, existing?.raw_published_at)),
            toNullable(choose(item.url, existing?.url)),
            toNullable(choose(item.mediaName, existing?.media_name)),
            toNullable(choose(item.author, existing?.author)),
            toNullable(choose(item.rating, existing?.rating)),
            JSON.stringify(cleaningRules),
            JSON.stringify(mergedSources),
            JSON.stringify(queryKeys),
            finite(item.relevanceScore, finite(existing?.relevance_score, 0)),
            finite(item.heatScore, finite(existing?.heat_score, 0)),
            JSON.stringify(sentiment),
            sentiment.score,
            sentiment.label,
            JSON.stringify(sentiment.factors),
            fetchTime,
            createdAt,
            nowIso,
          );
        }
      });
      return clean.length;
    },

    queryItems({ query, symbol, category = 'all', sentiment = 'all', factor = 'all', sort = 'heat', limit = 30 } = {}) {
      ensureOpen();
      const filters = buildFilters({ query, symbol, category, sentiment, factor });
      const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 30;
      const rows = stmt('SELECT * FROM intel_items' + filters.where + orderBy(sort) + ' LIMIT ?')
        .all(...filters.params, safeLimit);
      return rows.map(mapItem);
    },

    countItems({ query, symbol, category = 'all', sentiment = 'all', factor = 'all' } = {}) {
      ensureOpen();
      const filters = buildFilters({ query, symbol, category, sentiment, factor });
      return stmt('SELECT COUNT(*) AS n FROM intel_items' + filters.where).get(...filters.params).n;
    },

    countByCategory({ query, symbol } = {}) {
      ensureOpen();
      const filters = buildFilters({ query, symbol, category: 'all' });
      const rows = stmt('SELECT category, COUNT(*) AS n FROM intel_items' + filters.where + ' GROUP BY category')
        .all(...filters.params);
      const result = { news: 0, announcement: 0, report: 0, flash: 0, social: 0 };
      for (const row of rows) {
        if (Object.prototype.hasOwnProperty.call(result, row.category)) {
          result[row.category] = row.n;
        }
      }
      return result;
    },

    countSentimentDistribution({ query, symbol } = {}) {
      ensureOpen();
      const filters = buildFilters({ query, symbol, category: 'all' });
      const rows = stmt('SELECT sentiment_label, COUNT(*) AS n FROM intel_items' + filters.where + ' GROUP BY sentiment_label')
        .all(...filters.params);
      const counts = { bullish: 0, bearish: 0, neutral: 0, mixed: 0 };
      for (const row of rows) {
        if (Object.prototype.hasOwnProperty.call(counts, row.sentiment_label)) {
          counts[row.sentiment_label] = row.n;
        }
      }
      const total = counts.bullish + counts.bearish + counts.neutral + counts.mixed;
      return {
        ...counts,
        total,
        bullishRatio: total === 0 ? 0 : Number((counts.bullish / total).toFixed(4)),
        bearishRatio: total === 0 ? 0 : Number((counts.bearish / total).toFixed(4)),
      };
    },

    getQueryCache(queryKey) {
      ensureOpen();
      return mapCache(stmt('SELECT * FROM intel_queries WHERE query_key = ?').get(queryKey));
    },

    saveQueryCache(entry) {
      ensureOpen();
      const nowIso = entry.updatedAt ?? new Date().toISOString();
      stmt([
        'INSERT INTO intel_queries (',
        'query_key, query, query_type, symbol, stock_name, fetched_at, sources_status, stats_json, updated_at',
        ') VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        'ON CONFLICT(query_key) DO UPDATE SET',
        'query = excluded.query, query_type = excluded.query_type,',
        'symbol = excluded.symbol, stock_name = excluded.stock_name,',
        'fetched_at = excluded.fetched_at, sources_status = excluded.sources_status,',
        'stats_json = excluded.stats_json, updated_at = excluded.updated_at',
      ].join(' ')).run(
        entry.queryKey,
        entry.query ?? '',
        entry.queryType ?? 'keyword',
        toNullable(entry.symbol),
        toNullable(entry.stockName),
        entry.fetchedAt,
        JSON.stringify(Array.isArray(entry.sourcesStatus) ? entry.sourcesStatus : []),
        JSON.stringify(entry.stats ?? {}),
        nowIso,
      );
      return mapCache(stmt('SELECT * FROM intel_queries WHERE query_key = ?').get(entry.queryKey));
    },

    countQueries() {
      ensureOpen();
      return stmt('SELECT COUNT(*) AS n FROM intel_queries').get().n;
    },

    createJob(job) {
      ensureOpen();
      const id = job.id ?? randomUUID();
      const nowIso = job.startedAt ?? new Date().toISOString();
      stmt([
        'INSERT INTO intel_jobs (',
        'id, type, status, started_at, finished_at, query, symbols,',
        'success_count, failure_count, item_count, new_count, duration_ms, error, stats_json',
        ') VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ].join(' ')).run(
        id,
        job.type ?? 'manual',
        job.status ?? 'running',
        nowIso,
        toNullable(job.finishedAt),
        toNullable(job.query),
        JSON.stringify(Array.isArray(job.symbols) ? job.symbols : []),
        job.successCount ?? 0,
        job.failureCount ?? 0,
        job.itemCount ?? 0,
        job.newCount ?? 0,
        toNullable(job.durationMs),
        toNullable(job.error),
        JSON.stringify(job.stats ?? {}),
      );
      return mapJob(stmt('SELECT * FROM intel_jobs WHERE id = ?').get(id));
    },

    updateJobRequest(id, { query, symbols } = {}) {
      ensureOpen();
      const current = stmt('SELECT * FROM intel_jobs WHERE id = ?').get(id);
      if (!current) {
        return null;
      }
      stmt('UPDATE intel_jobs SET query = ?, symbols = ? WHERE id = ?').run(
        toNullable(query === undefined ? current.query : query),
        JSON.stringify(Array.isArray(symbols) ? symbols : parseArray(current.symbols)),
        id,
      );
      return mapJob(stmt('SELECT * FROM intel_jobs WHERE id = ?').get(id));
    },

    markJobRunning(id, startedAt) {
      ensureOpen();
      stmt("UPDATE intel_jobs SET status = 'running', started_at = ? WHERE id = ?")
        .run(startedAt ?? new Date().toISOString(), id);
      return mapJob(stmt('SELECT * FROM intel_jobs WHERE id = ?').get(id));
    },

    finishJob(patch) {
      ensureOpen();
      stmt([
        'UPDATE intel_jobs SET',
        'status = ?, finished_at = ?, success_count = ?, failure_count = ?,',
        'item_count = ?, new_count = ?, duration_ms = ?, error = ?, stats_json = ?',
        'WHERE id = ?',
      ].join(' ')).run(
        patch.status,
        patch.finishedAt,
        patch.successCount ?? 0,
        patch.failureCount ?? 0,
        patch.itemCount ?? 0,
        patch.newCount ?? 0,
        toNullable(patch.durationMs),
        toNullable(patch.error),
        JSON.stringify(patch.stats ?? {}),
        patch.id,
      );
      return mapJob(stmt('SELECT * FROM intel_jobs WHERE id = ?').get(patch.id));
    },

    getJob(id) {
      ensureOpen();
      return mapJob(stmt('SELECT * FROM intel_jobs WHERE id = ?').get(id));
    },

    listJobs(options = {}) {
      ensureOpen();
      const opts = typeof options === 'number' ? { limit: options } : options;
      const safeLimit = Number.isInteger(opts.limit) && opts.limit > 0 ? Math.min(opts.limit, 500) : 20;
      const rows = opts.type
        ? stmt('SELECT * FROM intel_jobs WHERE type = ? ORDER BY started_at DESC, id DESC LIMIT ?').all(opts.type, safeLimit)
        : stmt('SELECT * FROM intel_jobs ORDER BY started_at DESC, id DESC LIMIT ?').all(safeLimit);
      return rows.map(mapJob);
    },

    countJobs(type = null) {
      ensureOpen();
      return type
        ? stmt('SELECT COUNT(*) AS n FROM intel_jobs WHERE type = ?').get(type).n
        : stmt('SELECT COUNT(*) AS n FROM intel_jobs').get().n;
    },

    recoverInterruptedJobs({ finishedAt = new Date().toISOString(), error = 'PROCESS_RESTART: 进程重启前的任务已中断' } = {}) {
      ensureOpen();
      const info = stmt([
        "UPDATE intel_jobs SET status = 'failed', finished_at = ?, error = ?",
        "WHERE status IN ('running', 'queued')",
      ].join(' ')).run(finishedAt, error);
      return Number(info.changes ?? 0);
    },

    pruneJobs(keep = 200) {
      ensureOpen();
      const safeKeep = Number.isInteger(keep) && keep > 0 ? keep : 200;
      const info = stmt([
        'DELETE FROM intel_jobs WHERE id NOT IN (',
        'SELECT id FROM intel_jobs ORDER BY started_at DESC, id DESC LIMIT ?',
        ')',
      ].join(' ')).run(safeKeep);
      return Number(info.changes ?? 0);
    },

    getStorageStats() {
      ensureOpen();
      return {
        totalItems: stmt('SELECT COUNT(*) AS n FROM intel_items').get().n,
        totalQueries: stmt('SELECT COUNT(*) AS n FROM intel_queries').get().n,
        totalJobs: stmt('SELECT COUNT(*) AS n FROM intel_jobs').get().n,
        byCategory: store.countByCategory(),
        sentimentDistribution: store.countSentimentDistribution(),
      };
    },

    transaction,
    close() {
      if (closed) {
        return;
      }
      closed = true;
      statements.clear();
      db.close();
    },
    get isClosed() {
      return closed;
    },
  };

  return store;
}

export { openIntelStore as openStore };
export default openIntelStore;
