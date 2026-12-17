/**
 * 量化看板路由：
 *   GET /api/quant/:symbol/intraday
 *   GET /api/quant/:symbol?range=1W|1M|3M|1Y
 *
 * createQuantHandlers(service, { logger }) 返回 { getQuant, getIntraday }，与 live/intel 的
 * createXHandlers 约定一致：错误在本层统一转 JSON，未知错误不泄露内部细节。
 * 另提供可选的 createQuantRouter / mountQuantRoutes，便于独立装配或测试。
 */
import { Router } from 'express';
import { QuantError, isQuantError } from './service.js';

const HANDLERS_MARK = Symbol('quantHandlers');

function isEnded(res) {
  return Boolean(res && (res.writableEnded || res.destroyed));
}

function isAbortLike(error) {
  if (!error || typeof error !== 'object') return false;
  return (
    error.name === 'AbortError' ||
    error.code === 'ABORT_ERR' ||
    error.code === 'PROVIDER_ABORTED' ||
    error.code === 'QUANT_ABORTED'
  );
}

function sendError(error, res, logger) {
  if (isEnded(res)) return;
  if (isQuantError(error)) {
    // QUANT_ABORTED 的 HTTP 语义固定为 499（即使上游构造时漏传 status）。
    const status = error.code === 'QUANT_ABORTED' ? 499 : error.status;
    if (Number.isInteger(error.retryAfterSeconds) && typeof res.setHeader === 'function') {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
    }
    res.status(status).json(error.toJSON());
    return;
  }
  // 非 QuantError 的 AbortError 也属于明确的中止语义：客户端仍在等待时回 499，不记未知异常、不泄露细节。
  if (isAbortLike(error)) {
    const aborted = new QuantError('QUANT_ABORTED', '请求已取消', { status: 499, cause: error });
    res.status(499).json(aborted.toJSON());
    return;
  }
  logger?.error?.('[qinghe-quant] 未处理异常:', error?.message ?? error);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: '服务开小差了，请稍后再试' } });
}

function invalidRange(message = '请选择 1W、1M、3M 或 1Y') {
  return new QuantError('INVALID_RANGE', message, { status: 400 });
}

/**
 * 把处理函数包成 Express 处理器：统一错误出口 + 客户端断开时中止等待（AbortSignal）。
 * 注意：AbortController 只影响本请求对共享 in-flight 结果的等待，不会取消其他请求共享的底层抓取。
 */
function wrap(handler, logger) {
  return async function quantRouteHandler(req, res) {
    const controller = new AbortController();
    const onClose = () => {
      if (!res?.writableEnded) controller.abort(new Error('client_closed'));
    };
    let detach = () => {};
    if (res && typeof res.on === 'function') {
      res.on('close', onClose);
      detach = () => {
        if (typeof res.off === 'function') res.off('close', onClose);
        else if (typeof res.removeListener === 'function') res.removeListener('close', onClose);
      };
    }
    try {
      await handler(req, res, controller.signal);
    } catch (error) {
      // 客户端主动断开：响应已无法写回，不产生 502，也不把无害断开记为未知异常。
      if (isEnded(res)) return;
      // 只有客户端确实已取消（signal aborted）才静默；服务/上游自行抛出的 AbortError、
      // QUANT_ABORTED 若客户端仍在等待，必须经 sendError 回 499，不能吞掉导致请求悬挂。
      if (controller.signal.aborted) return;
      sendError(error, res, logger);
    } finally {
      detach();
    }
  };
}

/**
 * 创建量化 HTTP 处理器。service 只需具备 getQuant(symbol, range, {signal}) 与 getIntraday(symbol, {signal})；
 * 支持真实服务，也支持测试注入的假服务。参数校验由 service 完成（400 INVALID_SYMBOL / INVALID_RANGE）。
 */
export function createQuantHandlers(service, { logger = console } = {}) {
  if (
    !service ||
    typeof service.getQuant !== 'function' ||
    typeof service.getIntraday !== 'function'
  ) {
    throw new TypeError('createQuantHandlers 需要提供 getQuant 与 getIntraday 的量化服务');
  }

  const getQuant = wrap(async (req, res, signal) => {
    const params = req.params ?? {};
    const query = req.query ?? {};
    const range = query.range;
    if (Array.isArray(range)) throw invalidRange('range 参数只能提供一个值');
    if (range !== undefined && typeof range !== 'string') throw invalidRange();
    const data = await service.getQuant(params.symbol, range, { signal });
    if (res.writableEnded || signal.aborted) return;
    res.status(200).json(data);
  }, logger);

  const getIntraday = wrap(async (req, res, signal) => {
    const params = req.params ?? {};
    const data = await service.getIntraday(params.symbol, { signal });
    if (res.writableEnded || signal.aborted) return;
    res.status(200).json(data);
  }, logger);

  const handlers = { getQuant, getIntraday };
  Object.defineProperty(handlers, HANDLERS_MARK, { value: true });
  return handlers;
}

function resolveHandlers(serviceOrHandlers, options) {
  if (serviceOrHandlers && serviceOrHandlers[HANDLERS_MARK]) return serviceOrHandlers;
  if (
    serviceOrHandlers &&
    typeof serviceOrHandlers.getQuant === 'function' &&
    typeof serviceOrHandlers.getIntraday === 'function'
  ) {
    return createQuantHandlers(serviceOrHandlers, options);
  }
  throw new TypeError('createQuantRouter 需要量化服务或 createQuantHandlers 返回的处理器');
}

/**
 * 可选 Router。同时注册 /api/quant/... 绝对路径与相对路径：
 *   app.use(createQuantRouter(service))            → /api/quant/... 生效
 *   app.use('/api/quant', createQuantRouter(service)) → /api/quant/... 生效（相对路由）
 * 路由顺序固定为 intraday 在前，避免 /:symbol 抢先匹配。
 */
export function createQuantRouter(serviceOrHandlers, options = {}) {
  const handlers = resolveHandlers(serviceOrHandlers, options);
  const router = Router();
  for (const prefix of ['/api/quant', '']) {
    router.get(`${prefix}/:symbol/intraday`, handlers.getIntraday);
    router.get(`${prefix}/:symbol`, handlers.getQuant);
  }
  return router;
}

/** 可选装配助手：把量化 Router 挂到 app 的 /api/quant 下；返回 app 便于链式调用。 */
export function mountQuantRoutes(app, serviceOrHandlers, options = {}) {
  if (!app || typeof app.use !== 'function') {
    throw new TypeError('mountQuantRoutes 需要 Express app 或 Router');
  }
  app.use('/api/quant', createQuantRouter(serviceOrHandlers, options));
  return app;
}

export default { createQuantHandlers, createQuantRouter, mountQuantRoutes };
