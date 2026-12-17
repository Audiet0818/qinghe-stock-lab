/**
 * 青禾行情 API（Express 5 / ESM）
 *
 * 只读接口（默认 demo 固定样本）：
 *   GET /api/health
 *   GET /api/stocks?query=
 *   GET /api/stocks/:symbol?range=1W|1M|3M|1Y
 *
 * 传 ?mode=live 时走 SQLite 缓存 + 腾讯真实行情：
 *   GET /api/health?mode=live
 *   GET /api/stocks?mode=live&query=
 *   GET /api/stocks/:symbol?mode=live&range=
 *   GET /api/quant/:symbol?range=1W|1M|3M|1Y
 *   GET /api/quant/:symbol/intraday
 *   GET /api/data/status
 *   GET /api/data/jobs?limit=20
 *   POST /api/data/refresh
 * live 依赖按请求懒加载，demo 路径不会创建数据库或发网络请求。
 *
 * 生产环境由同一个应用托管 frontend/dist（SPA fallback 只作用于非 /api 路径）。
 * CORS 默认放开 `*`，可用 CORS_ORIGIN 传逗号分隔的白名单收紧。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import cors from 'cors';
import express from 'express';

import {
  AS_OF,
  DATA_SOURCE,
  DEFAULT_RANGE,
  getStockDetail,
  isRange,
  listStocks,
} from './data/stocks.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** stock-material/ 目录。 */
export const PROJECT_ROOT = path.resolve(HERE, '..');

export const DEFAULT_STATIC_DIR = path.join(PROJECT_ROOT, 'frontend', 'dist');

const STOCK_NOT_FOUND = Object.freeze({
  code: 'STOCK_NOT_FOUND',
  message: '没有找到该股票，试试其他代码或名称',
});

const INVALID_RANGE = Object.freeze({
  code: 'INVALID_RANGE',
  message: '请选择 1W、1M、3M 或 1Y',
});

const ROUTE_NOT_FOUND = Object.freeze({
  code: 'NOT_FOUND',
  message: '接口不存在',
});

const RESOURCE_NOT_FOUND = Object.freeze({
  code: 'NOT_FOUND',
  message: '资源不存在',
});

const INTERNAL_ERROR = Object.freeze({
  code: 'INTERNAL_ERROR',
  message: '服务开小差了，请稍后再试',
});

const INVALID_MODE = Object.freeze({
  code: 'INVALID_MODE',
  message: 'mode 只支持 demo 或 live',
});

const LIVE_DISABLED = Object.freeze({
  code: 'LIVE_DISABLED',
  message: '实时行情未启用',
});

const INTEL_DISABLED = Object.freeze({
  code: 'INTEL_DISABLED',
  message: '场外信息未启用',
});

const QUANT_DISABLED = Object.freeze({
  code: 'QUANT_DISABLED',
  message: '量化看板未启用',
});

const INVALID_JSON = Object.freeze({
  code: 'INVALID_JSON',
  message: '请求体不是有效的 JSON',
});

const MODE_DEMO = 'demo';
const MODE_LIVE = 'live';

/** 缺省 mode 保持旧 demo 语义；非法值交给调用方返回 400。 */
function readMode(req) {
  const raw = req.query.mode;
  if (raw === undefined) {
    return MODE_DEMO;
  }
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

/**
 * CORS_ORIGIN:
 *   未设置或 "*"  -> 允许任意来源（本地开发）
 *   "a,b"        -> 仅回显白名单内的 Origin
 */
export function resolveCorsOrigin(rawOrigin) {
  const value = (rawOrigin ?? '*').trim();
  if (value === '' || value === '*') {
    return '*';
  }
  return value.split(',').map((entry) => entry.trim()).filter(Boolean);
}

function readQueryString(value) {
  return typeof value === 'string' ? value : '';
}

const API_ENTRY_PATHS = new Set(['/api', '/api/index', '/api/index.js', '/index']);

/** 过滤控制字符、反斜杠、`..` 与 `?`/`#`，避免拼接出越界或第二段查询。 */
function sanitizeRelativePath(value) {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\\/g, '/')
    .split('/')
    .map((segment) => segment.replace(/[?#]/g, '').trim())
    .filter((segment) => segment !== '' && segment !== '.' && segment !== '..')
    .join('/');
}

/**
 * 还原 Vercel rewrite 丢掉的请求路径。
 *
 * 平台调用 Serverless 函数时 req.url 可能只剩入口路径（/api/index.js 或 /index），
 * 因此 vercel.json 用 `destination: "/api/index.js?__path=:path*` 显式携带原路径。
 * 这里把 __path 还原成 /api/... 并剔除内部参数，range/query 等业务参数原样保留；
 * 若平台保留了 /api/index.js/... 后缀，则优先使用后缀。
 * 本地直连 backend/app.js 时不会命中这段逻辑。
 */
function restoreApiUrl(req, _res, next) {
  const queryIndex = req.url.indexOf('?');
  const pathname = queryIndex === -1 ? req.url : req.url.slice(0, queryIndex);
  const search = queryIndex === -1 ? '' : req.url.slice(queryIndex + 1);

  const isEntry = API_ENTRY_PATHS.has(pathname) || pathname.startsWith('/api/index.js/');
  if (!isEntry) {
    next();
    return;
  }

  const params = new URLSearchParams(search);
  const hasMarker = params.has('__path');
  const marker = hasMarker ? (params.getAll('__path').at(-1) ?? '') : '';
  const suffix = pathname.startsWith('/api/index.js/') ? pathname.slice('/api/index.js'.length) : '';

  if (!hasMarker && suffix === '') {
    next();
    return;
  }

  params.delete('__path');
  const relative = sanitizeRelativePath(suffix === '' ? marker : suffix);
  const apiPath = relative === '' ? '/api' : `/api/${relative}`;
  const nextSearch = params.toString();

  req.url = nextSearch === '' ? apiPath : `${apiPath}?${nextSearch}`;
  next();
}

function mountFrontend(app, staticDir) {
  const indexFile = path.join(staticDir, 'index.html');
  app.use(express.static(staticDir, { index: false, fallthrough: true }));
  app.use((req, res, next) => {
    const method = req.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      next();
      return;
    }
    if (!fs.existsSync(indexFile)) {
      next();
      return;
    }
    res.sendFile(indexFile);
  });
}

/**
 * 创建应用。测试通过 options 注入临时静态目录或 CORS 白名单；
 * 生产使用默认值（frontend/dist、CORS_ORIGIN、STATIC_DIR）。
 */
export function createApp(options = {}) {
  const app = express();
  app.disable('x-powered-by');

  const corsOrigin = resolveCorsOrigin(options.corsOrigin ?? process.env.CORS_ORIGIN);
  app.use(cors({
    origin: corsOrigin,
    methods: ['GET', 'HEAD', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Accept'],
    maxAge: 600,
    optionsSuccessStatus: 204,
  }));

  app.use(express.json({ limit: '64kb' }));
  app.use(restoreApiUrl);

  // 接口响应不做缓存，固定样本每次返回同一份快照。
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // live 服务按应用实例懒加载：demo 请求不会加载 provider / SQLite。
  const liveOptions = { ...(options.liveOptions ?? {}) };
  if (options.liveProvider !== undefined) {
    liveOptions.provider = options.liveProvider;
  }
  if (options.liveDbPath !== undefined) {
    liveOptions.dbPath = options.liveDbPath;
  }
  if (options.now !== undefined) {
    liveOptions.now = options.now;
  }

  const live = {
    enabled: options.live !== false,
    promise: null,
    service: null,
    handlers: null,
    load() {
      if (!this.enabled) {
        return Promise.reject(Object.assign(new Error(LIVE_DISABLED.message), {
          status: 503,
          code: LIVE_DISABLED.code,
        }));
      }
      if (this.promise === null) {
        this.promise = import('./live/index.js')
          .then(async (module) => {
            const service = await module.createDefaultLiveService(liveOptions);
            this.service = service;
            this.handlers = module.createLiveHandlers(service);
            return this.handlers;
          })
          .catch((error) => {
            this.promise = null;
            this.service = null;
            this.handlers = null;
            throw error;
          });
      }
      return this.promise;
    },
  };

  // 场外信息同样按应用实例懒加载：demo 请求不会加载 provider / SQLite。
  const intelOptions = { ...(options.intelOptions ?? {}) };
  if (options.intelProvider !== undefined) {
    intelOptions.provider = options.intelProvider;
  }
  if (options.intelCleaner !== undefined) {
    intelOptions.cleaner = options.intelCleaner;
  }
  if (options.intelDbPath !== undefined) {
    intelOptions.dbPath = options.intelDbPath;
  }
  if (options.intelSentiment !== undefined) {
    intelOptions.sentiment = options.intelSentiment;
  }
  if (options.now !== undefined) {
    intelOptions.now = options.now;
  }

  const intel = {
    enabled: options.intel !== false,
    promise: null,
    service: null,
    handlers: null,
    load() {
      if (!this.enabled) {
        return Promise.reject(Object.assign(new Error(INTEL_DISABLED.message), {
          status: 503,
          code: INTEL_DISABLED.code,
        }));
      }
      if (this.promise === null) {
        this.promise = import('./intel/index.js')
          .then(async (module) => {
            const service = await module.createDefaultIntelService(intelOptions);
            this.service = service;
            this.handlers = module.createIntelHandlers(service);
            return this.handlers;
          })
          .catch((error) => {
            this.promise = null;
            this.service = null;
            this.handlers = null;
            throw error;
          });
      }
      return this.promise;
    },
  };

  // 量化看板独立懒加载：真实OHLCV/分时与指标计算不依赖旧行情SQLite。
  const quantOptions = { ...(options.quantOptions ?? {}) };
  if (options.quantProvider !== undefined) {
    quantOptions.provider = options.quantProvider;
  }
  if (options.now !== undefined) {
    quantOptions.now = options.now;
  }

  const quant = {
    enabled: options.quant !== false,
    promise: null,
    service: null,
    handlers: null,
    load() {
      if (!this.enabled) {
        return Promise.reject(Object.assign(new Error(QUANT_DISABLED.message), {
          status: 503,
          code: QUANT_DISABLED.code,
        }));
      }
      if (this.promise === null) {
        this.promise = import('./quant/index.js')
          .then(async (module) => {
            const service = await module.createDefaultQuantService(quantOptions);
            this.service = service;
            this.handlers = module.createQuantHandlers(service);
            return this.handlers;
          })
          .catch((error) => {
            this.promise = null;
            this.service = null;
            this.handlers = null;
            throw error;
          });
      }
      return this.promise;
    },
  };

  const liveRoute = (name) => (req, res, next) => {
    live.load()
      .then((handlers) => handlers[name](req, res))
      .catch((error) => {
        if (error && Number.isInteger(error.status)) {
          res.status(error.status).json({
            error: { code: error.code ?? 'LIVE_UNAVAILABLE', message: error.message },
          });
          return;
        }
        next(error);
      });
  };

  const intelRoute = (name) => (req, res, next) => {
    intel.load()
      .then((handlers) => handlers[name](req, res))
      .catch((error) => {
        if (error && Number.isInteger(error.status)) {
          res.status(error.status).json({
            error: { code: error.code ?? 'INTEL_UNAVAILABLE', message: error.message },
          });
          return;
        }
        next(error);
      });
  };

  const quantRoute = (name) => (req, res, next) => {
    quant.load()
      .then((handlers) => handlers[name](req, res))
      .catch((error) => {
        if (error && Number.isInteger(error.status)) {
          res.status(error.status).json({
            error: { code: error.code ?? 'QUANT_UNAVAILABLE', message: error.message },
          });
          return;
        }
        next(error);
      });
  };

  const liveStatus = liveRoute('status');
  const liveJobs = liveRoute('jobs');
  const liveRefresh = liveRoute('refresh');
  const liveHealth = liveRoute('health');
  const liveListStocks = liveRoute('listStocks');
  const liveGetStock = liveRoute('getStock');

  app.use('/api/data', (req, res, next) => {
    if (!live.enabled) {
      res.status(503).json({ error: LIVE_DISABLED });
      return;
    }
    next();
  });
  app.get('/api/data/status', liveStatus);
  app.get('/api/data/jobs', liveJobs);
  app.post('/api/data/refresh', liveRefresh);

  // 场外信息接口与行情接口各自懒加载；demo 股票/健康检查不会触发 SQLite。
  const intelGet = intelRoute('getIntel');
  const intelRadar = intelRoute('radar');
  const intelStatus = intelRoute('status');
  const intelJobs = intelRoute('jobs');
  const intelCollect = intelRoute('collect');

  app.use('/api/intel', (req, res, next) => {
    if (!intel.enabled) {
      res.status(503).json({ error: INTEL_DISABLED });
      return;
    }
    next();
  });
  app.get('/api/intel/radar', intelRadar);
  app.get('/api/intel/status', intelStatus);
  app.get('/api/intel/jobs', intelJobs);
  app.post('/api/intel/collect', intelCollect);
  app.get('/api/intel', intelGet);

  const quantGet = quantRoute('getQuant');
  const quantIntraday = quantRoute('getIntraday');

  app.use('/api/quant', (req, res, next) => {
    if (!quant.enabled) {
      res.status(503).json({ error: QUANT_DISABLED });
      return;
    }
    next();
  });
  app.get('/api/quant/:symbol/intraday', quantIntraday);
  app.get('/api/quant/:symbol', quantGet);

  app.get('/api/health', (req, res, next) => {
    const mode = readMode(req);
    if (mode === MODE_LIVE) {
      liveHealth(req, res, next);
      return;
    }
    if (mode !== MODE_DEMO) {
      res.status(400).json({ error: INVALID_MODE });
      return;
    }
    res.json({
      status: 'ok',
      service: 'qinghe-api',
      dataSource: DATA_SOURCE,
      asOf: AS_OF,
    });
  });

  app.get('/api/stocks', (req, res, next) => {
    const mode = readMode(req);
    if (mode === MODE_LIVE) {
      liveListStocks(req, res, next);
      return;
    }
    if (mode !== MODE_DEMO) {
      res.status(400).json({ error: INVALID_MODE });
      return;
    }
    const items = listStocks(readQueryString(req.query.query));
    res.json({
      items,
      total: items.length,
      dataSource: DATA_SOURCE,
      asOf: AS_OF,
    });
  });

  app.get('/api/stocks/:symbol', (req, res, next) => {
    const mode = readMode(req);
    if (mode === MODE_LIVE) {
      liveGetStock(req, res, next);
      return;
    }
    if (mode !== MODE_DEMO) {
      res.status(400).json({ error: INVALID_MODE });
      return;
    }
    const rawRange = req.query.range;
    const range = rawRange === undefined ? DEFAULT_RANGE : readQueryString(rawRange);
    if (!isRange(range)) {
      res.status(400).json({ error: INVALID_RANGE });
      return;
    }
    const detail = getStockDetail(req.params.symbol, range);
    if (!detail) {
      res.status(404).json({ error: STOCK_NOT_FOUND });
      return;
    }
    res.json(detail);
  });

  // 所有未知 /api 路径统一返回 JSON 404，绝不落到 SPA fallback。
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: ROUTE_NOT_FOUND });
  });

  const staticDir = options.staticDir ?? process.env.STATIC_DIR ?? DEFAULT_STATIC_DIR;
  const serveStatic = options.serveStatic ?? process.env.SERVE_STATIC !== 'false';
  // 始终挂载：dist 可能在服务启动之后才构建出来，静态文件与 index.html 都按请求实时检查。
  if (serveStatic) {
    mountFrontend(app, staticDir);
  }

  app.use((_req, res) => {
    res.status(404).json({ error: RESOURCE_NOT_FOUND });
  });

  // 兜底错误处理：保持 JSON 形状，避免 Express 默认 HTML 错误页。
  app.use((error, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error?.type === 'entity.parse.failed') {
      res.status(400).json({ error: INVALID_JSON });
      return;
    }
    if (error?.type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: '请求体过大' } });
      return;
    }
    console.error('[qinghe-api] 未处理异常:', error?.message ?? error);
    res.status(500).json({ error: INTERNAL_ERROR });
  });

  // server.js 通过这里启停后台预热/定时采集；测试中不调用就不会有定时器。
  app.locals.liveApi = {
    enabled: live.enabled,
    async getService() {
      await live.load();
      return live.service;
    },
    async close() {
      const service = live.service;
      live.service = null;
      live.handlers = null;
      live.promise = null;
      if (service) {
        await service.close();
      }
    },
  };

  app.locals.intelApi = {
    enabled: intel.enabled,
    async getService() {
      await intel.load();
      return intel.service;
    },
    async close() {
      const service = intel.service;
      intel.service = null;
      intel.handlers = null;
      intel.promise = null;
      if (service) {
        await service.close();
      }
    },
  };

  app.locals.quantApi = {
    enabled: quant.enabled,
    async getService() {
      await quant.load();
      return quant.service;
    },
    async close() {
      const service = quant.service;
      quant.service = null;
      quant.handlers = null;
      quant.promise = null;
      if (service && typeof service.close === 'function') {
        await service.close();
      }
    },
  };

  return app;
}

const app = createApp();

export default app;
