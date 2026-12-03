/**
 * live HTTP 处理器：只做参数校验与响应整形，业务在 service。
 * 错误统一 JSON：{ error: { code, message } }，与旧接口保持一致。
 */
import { DEFAULT_RANGE } from '../data/stocks.js';
import { isLiveError } from './errors.js';

const INTERNAL_ERROR = Object.freeze({
  code: 'INTERNAL_ERROR',
  message: '服务开小差了，请稍后再试',
});

function readQueryString(value) {
  return typeof value === 'string' ? value : '';
}

function parseLimit(raw) {
  if (raw === undefined) {
    return undefined;
  }
  const parsed = Number.parseInt(readQueryString(raw), 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return undefined;
  }
  return Math.min(parsed, 200);
}

export function createLiveHandlers(service, { logger = console } = {}) {
  function sendError(res, error) {
    if (isLiveError(error)) {
      if (Number.isInteger(error.retryAfterSeconds)) {
        res.setHeader('Retry-After', String(error.retryAfterSeconds));
      }
      res.status(error.status).json(error.toJSON());
      return;
    }
    logger.error?.('[qinghe-live] 未处理异常:', error?.message ?? error);
    res.status(500).json({ error: INTERNAL_ERROR });
  }

  function wrap(handler) {
    return async (req, res) => {
      try {
        await handler(req, res);
      } catch (error) {
        sendError(res, error);
      }
    };
  }

  return {
    health: wrap(async (_req, res) => {
      const status = service.getStatus();
      res.json({
        status: 'ok',
        service: 'qinghe-api',
        mode: 'live',
        dataSource: 'tencent',
        provider: status.provider,
        // asOf 只放市场时间；采集时间放 metadata.fetchedAt，绝不把抓取时刻伪装成行情时刻。
        asOf: service.latestMarketAsOf(),
        metadata: {
          fetchedAt: status.lastSuccessAt,
          provider: status.provider?.id ?? 'tencent',
        },
        storage: status.storage,
        scheduler: status.scheduler,
      });
    }),

    status: wrap(async (_req, res) => {
      res.json(service.getStatus());
    }),

    jobs: wrap(async (req, res) => {
      res.json(service.listJobs(parseLimit(req.query.limit)));
    }),

    refresh: wrap(async (req, res) => {
      const body = req.body;
      let symbols;
      if (Array.isArray(body) || (body !== undefined && body !== null && typeof body !== 'object')) {
        res.status(400).json({ error: { code: 'INVALID_SYMBOLS', message: '请求体必须是 JSON 对象' } });
        return;
      }
      if (body && body.symbols !== undefined) {
        symbols = body.symbols;
      }
      const result = service.requestRefresh({ symbols });
      res.status(202).json({
        job: result.job,
        merged: result.merged,
        queued: Boolean(result.queued),
      });
    }),

    listStocks: wrap(async (req, res) => {
      res.json(await service.listLiveStocks(readQueryString(req.query.query)));
    }),

    getStock: wrap(async (req, res) => {
      const rawRange = req.query.range;
      const range = rawRange === undefined ? DEFAULT_RANGE : readQueryString(rawRange);
      res.json(await service.getStockDetail(req.params.symbol, range));
    }),
  };
}
