/**
 * 场外信息 HTTP 处理器：只做参数校验与响应整形，业务在 service。
 * 错误统一 JSON：{ error: { code, message } }。
 */
import { IntelError, isIntelError } from './errors.js';

const INTERNAL_ERROR = Object.freeze({
  code: 'INTERNAL_ERROR',
  message: '服务开小差了，请稍后再试',
});

function readString(value) {
  return typeof value === 'string' ? value : '';
}

function parseLimit(raw, fallback) {
  if (raw === undefined) {
    return fallback;
  }
  if (typeof raw !== 'string' || !/^[0-9]+$/.test(raw)) {
    throw new IntelError('INVALID_LIMIT', 'limit 必须是正整数', { status: 400 });
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 100) {
    throw new IntelError('INVALID_LIMIT', 'limit 必须是 1 到 100 的整数', { status: 400 });
  }
  return parsed;
}

function parseRefresh(raw) {
  if (raw === undefined) {
    return false;
  }
  if (raw === '1' || raw === 'true') {
    return true;
  }
  if (raw === '0' || raw === 'false') {
    return false;
  }
  throw new IntelError('INVALID_REFRESH', 'refresh 只支持 0 或 1', { status: 400 });
}

export function createIntelHandlers(service, { logger = console } = {}) {
  function sendError(res, error) {
    if (isIntelError(error)) {
      if (Number.isInteger(error.retryAfterSeconds)) {
        res.setHeader('Retry-After', String(error.retryAfterSeconds));
      }
      res.status(error.status).json(error.toJSON());
      return;
    }
    logger.error?.('[qinghe-intel] 未处理异常:', error?.message ?? error);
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
    getIntel: wrap(async (req, res) => {
      if (Array.isArray(req.query.q)) {
        throw new IntelError('INVALID_QUERY', 'q 只能传一个字符串', { status: 400 });
      }
      if (req.query.category !== undefined && typeof req.query.category !== 'string') {
        throw new IntelError('INVALID_CATEGORY', 'category 必须是字符串', { status: 400 });
      }
      if (req.query.sort !== undefined && typeof req.query.sort !== 'string') {
        throw new IntelError('INVALID_SORT', 'sort 必须是字符串', { status: 400 });
      }
      if (req.query.sentiment !== undefined && typeof req.query.sentiment !== 'string') {
        throw new IntelError('INVALID_SENTIMENT', 'sentiment 必须是字符串', { status: 400 });
      }
      if (req.query.factor !== undefined && typeof req.query.factor !== 'string') {
        throw new IntelError('INVALID_FACTOR', 'factor 必须是字符串', { status: 400 });
      }
      if (req.query.limit !== undefined && typeof req.query.limit !== 'string') {
        throw new IntelError('INVALID_LIMIT', 'limit 必须是单个整数', { status: 400 });
      }
      const result = await service.queryIntel({
        q: readString(req.query.q),
        category: req.query.category,
        sentiment: req.query.sentiment,
        factor: req.query.factor,
        sort: req.query.sort,
        refresh: parseRefresh(req.query.refresh),
        limit: parseLimit(req.query.limit, 30),
      });
      res.json(result);
    }),

    radar: wrap(async (req, res) => {
      if (req.query.limit !== undefined && typeof req.query.limit !== 'string') {
        throw new IntelError('INVALID_LIMIT', 'limit 必须是单个整数', { status: 400 });
      }
      const result = await service.getRadar({
        limit: parseLimit(req.query.limit, 25),
        refresh: parseRefresh(req.query.refresh),
      });
      res.json(result);
    }),

    status: wrap(async (_req, res) => {
      res.json(service.getStatus());
    }),

    jobs: wrap(async (req, res) => {
      if (req.query.limit !== undefined && typeof req.query.limit !== 'string') {
        throw new IntelError('INVALID_LIMIT', 'limit 必须是单个整数', { status: 400 });
      }
      res.json(service.listJobs(parseLimit(req.query.limit, 20)));
    }),

    collect: wrap(async (req, res) => {
      const body = req.body;
      if (body === undefined || body === null) {
        res.status(400).json({ error: { code: 'INVALID_BODY', message: '请求体必须是 JSON 对象' } });
        return;
      }
      if (Array.isArray(body) || typeof body !== 'object') {
        res.status(400).json({ error: { code: 'INVALID_BODY', message: '请求体必须是 JSON 对象' } });
        return;
      }
      const result = service.requestCollect({
        query: body.query,
        symbols: body.symbols,
      });
      res.status(202).json({
        job: result.job,
        merged: result.merged,
        queued: result.queued,
      });
    }),
  };
}

export default createIntelHandlers;
