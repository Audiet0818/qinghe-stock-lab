/**
 * live 运行参数与环境变量解析。
 *
 * 环境变量：
 *   QINGHE_DB_PATH                SQLite 文件路径（默认 stock-material/data/qinghe.sqlite）
 *   QINGHE_STORAGE_PERSISTENT     "0" 标记免费云实例临时磁盘
 *   QINGHE_LIVE                   "0" 关闭 server.js 的启动预热与定时采集
 *   QINGHE_LIVE_INTERVAL_SECONDS  定时采集间隔（默认 300）
 *   QINGHE_QUOTE_TTL_SECONDS      报价缓存时间（默认 60）
 *   QINGHE_HISTORY_TTL_SECONDS    日线缓存时间（默认 21600 = 6 小时）
 *
 * Serverless（VERCEL / AWS_LAMBDA_FUNCTION_NAME / NETLIFY / CF_PAGES 等）
 * 默认落到系统临时目录，只保证单实例存活期内可用，不承诺持久化。
 */
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** stock-material/backend */
export const BACKEND_ROOT = path.resolve(HERE, '..');
/** stock-material */
export const PROJECT_ROOT = path.resolve(BACKEND_ROOT, '..');

export const DEFAULT_DB_FILE = path.join(PROJECT_ROOT, 'data', 'qinghe.sqlite');

export const LIVE_DEFAULTS = Object.freeze({
  quoteTtlSeconds: 60,
  historyTtlSeconds: 21600,
  intervalSeconds: 300,
  maxHistoryPoints: 400,
  historyConcurrency: 2,
  failureTtlMs: 15_000,
  maxJobsListed: 20,
  maxJobWindow: 200,
});

const SERVERLESS_KEYS = [
  'VERCEL',
  'AWS_LAMBDA_FUNCTION_NAME',
  'LAMBDA_TASK_ROOT',
  'NETLIFY',
  'CF_PAGES',
  'FUNCTIONS_WORKER_RUNTIME',
];

export function isServerless(env = process.env) {
  return SERVERLESS_KEYS.some((key) => {
    const value = env[key];
    return value !== undefined && value !== '' && value !== 'false';
  });
}

function positiveInt(raw, fallback) {
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function resolveLiveConfig(overrides = {}, env = process.env) {
  const serverless = overrides.serverless ?? isServerless(env);
  const fallbackDb = serverless
    ? path.join(os.tmpdir(), 'qinghe.sqlite')
    : DEFAULT_DB_FILE;
  const dbPath = overrides.dbPath ?? env.QINGHE_DB_PATH ?? fallbackDb;
  const persistent = overrides.persistent ?? (
    dbPath !== ':memory:' && !serverless
    && env.QINGHE_STORAGE_PERSISTENT !== '0'
    && env.QINGHE_STORAGE_PERSISTENT !== 'false'
  );

  return {
    dbPath,
    persistent,
    serverless,
    quoteTtlSeconds: positiveInt(
      overrides.quoteTtlSeconds ?? env.QINGHE_QUOTE_TTL_SECONDS,
      LIVE_DEFAULTS.quoteTtlSeconds,
    ),
    historyTtlSeconds: positiveInt(
      overrides.historyTtlSeconds ?? env.QINGHE_HISTORY_TTL_SECONDS,
      LIVE_DEFAULTS.historyTtlSeconds,
    ),
    // 最小 5 秒，避免误配 0/1 造成定时器空转。
    intervalSeconds: Math.max(5, positiveInt(
      overrides.intervalSeconds ?? env.QINGHE_LIVE_INTERVAL_SECONDS,
      LIVE_DEFAULTS.intervalSeconds,
    )),
    maxHistoryPoints: positiveInt(overrides.maxHistoryPoints, LIVE_DEFAULTS.maxHistoryPoints),
    historyConcurrency: positiveInt(overrides.historyConcurrency, LIVE_DEFAULTS.historyConcurrency),
    failureTtlMs: positiveInt(overrides.failureTtlMs, LIVE_DEFAULTS.failureTtlMs),
    maxJobsListed: positiveInt(overrides.maxJobsListed, LIVE_DEFAULTS.maxJobsListed),
    maxJobWindow: positiveInt(overrides.maxJobWindow, LIVE_DEFAULTS.maxJobWindow),
    schedulerEnabledByEnv: env.QINGHE_LIVE !== '0',
  };
}
