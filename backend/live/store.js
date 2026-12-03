/**
 * 轻量 SQLite 存储（node:sqlite DatabaseSync，同步 API）。
 *
 * 表结构：
 *   quotes        每支股票一行最新报价（symbol 主键，upsert 去重）
 *   history       日线点 (symbol, date) 联合主键，upsert 去重
 *   history_meta  每支股票的历史快照时间 / 拉取时间 / 点数
 *   jobs          采集任务生命周期
 *   state         全局状态（lastSuccessAt / lastAttemptAt / schema 版本）
 *
 * 生产默认 data/qinghe.sqlite；测试传临时文件或 ':memory:'。
 * 文件库开启 WAL 与 busy_timeout，重启后数据可恢复。
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_VERSION = '1';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quotes (
  symbol TEXT PRIMARY KEY,
  name TEXT,
  exchange TEXT,
  sector TEXT,
  currency TEXT,
  price REAL,
  previous_close REAL,
  "open" REAL,
  high REAL,
  low REAL,
  volume REAL,
  market_cap REAL,
  "change" REAL,
  change_percent REAL,
  description TEXT,
  as_of TEXT,
  fetched_at TEXT NOT NULL,
  provider TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quotes_fetched_at ON quotes(fetched_at);
CREATE TABLE IF NOT EXISTS history (
  symbol TEXT NOT NULL,
  date TEXT NOT NULL,
  close REAL NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (symbol, date)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS history_meta (
  symbol TEXT PRIMARY KEY,
  as_of TEXT,
  fetched_at TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  provider TEXT
);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  status TEXT NOT NULL, -- running | queued | success | partial | failed
  started_at TEXT NOT NULL,
  finished_at TEXT,
  requested_symbols TEXT NOT NULL,
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  quote_count INTEGER NOT NULL DEFAULT 0,
  history_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_started_at ON jobs(started_at DESC);
CREATE TABLE IF NOT EXISTS state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

const QUOTE_UPSERT = `
INSERT INTO quotes (
  symbol, name, exchange, sector, currency,
  price, previous_close, "open", high, low,
  volume, market_cap, "change", change_percent,
  description, as_of, fetched_at, provider
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(symbol) DO UPDATE SET
  name = excluded.name,
  exchange = excluded.exchange,
  sector = excluded.sector,
  currency = excluded.currency,
  price = excluded.price,
  previous_close = excluded.previous_close,
  "open" = excluded."open",
  high = excluded.high,
  low = excluded.low,
  volume = excluded.volume,
  market_cap = excluded.market_cap,
  "change" = excluded."change",
  change_percent = excluded.change_percent,
  description = excluded.description,
  as_of = excluded.as_of,
  fetched_at = excluded.fetched_at,
  provider = excluded.provider
`;

const HISTORY_UPSERT = `
INSERT INTO history (symbol, date, close, fetched_at) VALUES (?, ?, ?, ?)
ON CONFLICT(symbol, date) DO UPDATE SET
  close = excluded.close,
  fetched_at = excluded.fetched_at
`;

const HISTORY_PRUNE = `
DELETE FROM history
WHERE symbol = ?
  AND date < (
    SELECT date FROM history WHERE symbol = ? ORDER BY date DESC LIMIT 1 OFFSET ?
  )
`;

const HISTORY_META_UPSERT = `
INSERT INTO history_meta (symbol, as_of, fetched_at, points, provider) VALUES (?, ?, ?, ?, ?)
ON CONFLICT(symbol) DO UPDATE SET
  as_of = excluded.as_of,
  fetched_at = excluded.fetched_at,
  points = excluded.points,
  provider = excluded.provider
`;

function toNullable(value) {
  return value === undefined ? null : value;
}

function mapQuote(row) {
  if (!row) {
    return null;
  }
  return {
    symbol: row.symbol,
    name: row.name,
    exchange: row.exchange,
    sector: row.sector,
    currency: row.currency,
    price: row.price,
    previousClose: row.previous_close,
    open: row.open,
    high: row.high,
    low: row.low,
    volume: row.volume,
    marketCap: row.market_cap,
    change: row.change,
    changePercent: row.change_percent,
    description: row.description,
    asOf: row.as_of,
    fetchedAt: row.fetched_at,
    provider: row.provider,
  };
}

function mapJob(row) {
  if (!row) {
    return null;
  }
  let requestedSymbols = [];
  try {
    const parsed = JSON.parse(row.requested_symbols);
    if (Array.isArray(parsed)) {
      requestedSymbols = parsed.filter((symbol) => typeof symbol === 'string');
    }
  } catch {
    requestedSymbols = [];
  }
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at ?? null,
    requestedSymbols,
    successCount: row.success_count ?? 0,
    failureCount: row.failure_count ?? 0,
    quoteCount: row.quote_count ?? 0,
    historyCount: row.history_count ?? 0,
    durationMs: row.duration_ms ?? null,
    error: row.error ?? null,
  };
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function openStore(options = {}) {
  const file = options.file ?? ':memory:';
  const persistent = options.persistent ?? file !== ':memory:';
  const maxHistoryPoints = Number.isInteger(options.maxHistoryPoints) && options.maxHistoryPoints > 0
    ? options.maxHistoryPoints
    : 400;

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
        // 回滚失败时保留原始错误。
      }
      throw error;
    } finally {
      transactionDepth -= 1;
    }
  }

  let closed = false;
  function ensureOpen() {
    if (closed) {
      throw new Error('SQLite store 已关闭');
    }
  }

  stmt(`INSERT INTO meta (key, value) VALUES ('schemaVersion', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(SCHEMA_VERSION);

  return {
    file,
    persistent,
    maxHistoryPoints,

    getQuote(symbol) {
      ensureOpen();
      return mapQuote(stmt('SELECT * FROM quotes WHERE symbol = ?').get(symbol));
    },

    getLatestQuote() {
      ensureOpen();
      return mapQuote(stmt('SELECT * FROM quotes ORDER BY fetched_at DESC LIMIT 1').get());
    },

    listQuotes(symbols) {
      ensureOpen();
      const result = new Map();
      if (!Array.isArray(symbols) || symbols.length === 0) {
        return result;
      }
      const placeholders = symbols.map(() => '?').join(', ');
      const rows = stmt(`SELECT * FROM quotes WHERE symbol IN (${placeholders})`).all(...symbols);
      for (const row of rows) {
        result.set(row.symbol, mapQuote(row));
      }
      return result;
    },

    upsertQuotes(rows) {
      ensureOpen();
      const clean = (Array.isArray(rows) ? rows : []).filter((row) => row && typeof row.symbol === 'string');
      if (clean.length === 0) {
        return 0;
      }
      transaction(() => {
        const statement = stmt(QUOTE_UPSERT);
        for (const row of clean) {
          statement.run(
            row.symbol,
            toNullable(row.name),
            toNullable(row.exchange),
            toNullable(row.sector),
            toNullable(row.currency),
            toNullable(row.price),
            toNullable(row.previousClose),
            toNullable(row.open),
            toNullable(row.high),
            toNullable(row.low),
            toNullable(row.volume),
            toNullable(row.marketCap),
            toNullable(row.change),
            toNullable(row.changePercent),
            toNullable(row.description),
            toNullable(row.asOf),
            row.fetchedAt,
            row.provider,
          );
        }
      });
      return clean.length;
    },

    getHistory(symbol, limit = maxHistoryPoints) {
      ensureOpen();
      const rows = stmt(`
        SELECT date, close FROM (
          SELECT date, close FROM history WHERE symbol = ? ORDER BY date DESC LIMIT ?
        ) ORDER BY date ASC
      `).all(symbol, limit);
      const meta = stmt('SELECT * FROM history_meta WHERE symbol = ?').get(symbol);
      return {
        points: rows.map((row) => ({ date: row.date, close: row.close })),
        asOf: meta?.as_of ?? null,
        fetchedAt: meta?.fetched_at ?? null,
        provider: meta?.provider ?? null,
      };
    },

    upsertHistory(symbol, points, meta = {}) {
      ensureOpen();
      const valid = (Array.isArray(points) ? points : []).filter((point) => (
        point
        && typeof point.date === 'string'
        && DATE_PATTERN.test(point.date)
        && Number.isFinite(point.close)
        && point.close > 0
      ));
      if (valid.length === 0) {
        return 0;
      }
      const fetchedAt = meta.fetchedAt ?? new Date().toISOString();
      transaction(() => {
        const insert = stmt(HISTORY_UPSERT);
        for (const point of valid) {
          insert.run(symbol, point.date, point.close, fetchedAt);
        }
        stmt(HISTORY_PRUNE).run(symbol, symbol, Math.max(0, maxHistoryPoints - 1));
        const count = stmt('SELECT COUNT(*) AS n FROM history WHERE symbol = ?').get(symbol).n;
        stmt(HISTORY_META_UPSERT).run(
          symbol,
          toNullable(meta.asOf),
          fetchedAt,
          count,
          toNullable(meta.provider),
        );
      });
      return valid.length;
    },

    countQuotes() {
      ensureOpen();
      return stmt('SELECT COUNT(*) AS n FROM quotes').get().n;
    },

    countHistoryPoints() {
      ensureOpen();
      return stmt('SELECT COUNT(*) AS n FROM history').get().n;
    },

    countJobs() {
      ensureOpen();
      return stmt('SELECT COUNT(*) AS n FROM jobs').get().n;
    },

    counts() {
      return {
        quotes: this.countQuotes(),
        historyPoints: this.countHistoryPoints(),
        jobs: this.countJobs(),
      };
    },

    createJob(job) {
      ensureOpen();
      stmt(`
        INSERT INTO jobs (
          id, type, status, started_at, finished_at, requested_symbols,
          success_count, failure_count, quote_count, history_count, duration_ms, error
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        job.id,
        job.type,
        job.status,
        job.startedAt,
        toNullable(job.finishedAt),
        JSON.stringify(job.requestedSymbols ?? []),
        job.successCount ?? 0,
        job.failureCount ?? 0,
        job.quoteCount ?? 0,
        job.historyCount ?? 0,
        toNullable(job.durationMs),
        toNullable(job.error),
      );
      return mapJob(stmt('SELECT * FROM jobs WHERE id = ?').get(job.id));
    },

    finishJob(patch) {
      ensureOpen();
      stmt(`
        UPDATE jobs SET
          status = ?,
          finished_at = ?,
          success_count = ?,
          failure_count = ?,
          quote_count = ?,
          history_count = ?,
          duration_ms = ?,
          error = ?
        WHERE id = ?
      `).run(
        patch.status,
        patch.finishedAt,
        patch.successCount ?? 0,
        patch.failureCount ?? 0,
        patch.quoteCount ?? 0,
        patch.historyCount ?? 0,
        toNullable(patch.durationMs),
        toNullable(patch.error),
        patch.id,
      );
      return mapJob(stmt('SELECT * FROM jobs WHERE id = ?').get(patch.id));
    },

    /** 队列任务真正开始时更新状态与开始时间，durationMs 只统计实际采集耗时。 */
    markJobRunning(id, startedAt) {
      ensureOpen();
      stmt("UPDATE jobs SET status = 'running', started_at = ? WHERE id = ?").run(startedAt, id);
      return mapJob(stmt('SELECT * FROM jobs WHERE id = ?').get(id));
    },

    /** 合并待执行队列时更新任务类型与请求股票列表。 */
    updateJobRequest(id, { type, requestedSymbols }) {
      ensureOpen();
      stmt('UPDATE jobs SET type = ?, requested_symbols = ? WHERE id = ?').run(
        type,
        JSON.stringify(requestedSymbols ?? []),
        id,
      );
      return mapJob(stmt('SELECT * FROM jobs WHERE id = ?').get(id));
    },

    /** 只保留最近 keep 条任务，避免长期运行后 jobs 表无限增长。 */
    pruneJobs(keep) {
      ensureOpen();
      const safeKeep = Number.isInteger(keep) && keep > 0 ? keep : 200;
      const info = stmt(`
        DELETE FROM jobs WHERE id NOT IN (
          SELECT id FROM jobs ORDER BY started_at DESC, id DESC LIMIT ?
        )
      `).run(safeKeep);
      return Number(info.changes ?? 0);
    },

    /** 进程重启恢复：把上次进程遗留的 running/queued 任务标记为失败，不触碰已完成任务。 */
    recoverRunningJobs({ finishedAt, error }) {
      ensureOpen();
      const info = stmt(`
        UPDATE jobs SET status = 'failed', finished_at = ?, error = ?
        WHERE status IN ('running', 'queued')
      `).run(finishedAt, toNullable(error));
      return Number(info.changes ?? 0);
    },

    getJob(id) {
      ensureOpen();
      return mapJob(stmt('SELECT * FROM jobs WHERE id = ?').get(id));
    },

    listJobs({ limit = 20, type = null } = {}) {
      ensureOpen();
      const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 20;
      const rows = type
        ? stmt('SELECT * FROM jobs WHERE type = ? ORDER BY started_at DESC, id DESC LIMIT ?').all(type, safeLimit)
        : stmt('SELECT * FROM jobs ORDER BY started_at DESC, id DESC LIMIT ?').all(safeLimit);
      return rows.map(mapJob);
    },

    countJobsByType(type) {
      ensureOpen();
      return stmt('SELECT COUNT(*) AS n FROM jobs WHERE type = ?').get(type).n;
    },

    getState(key) {
      ensureOpen();
      const row = stmt('SELECT value FROM state WHERE key = ?').get(key);
      return row ? row.value : null;
    },

    setState(key, value) {
      ensureOpen();
      stmt(`INSERT INTO state (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, String(value));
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
}
