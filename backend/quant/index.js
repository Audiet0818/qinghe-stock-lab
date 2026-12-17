/** 量化看板独立入口：仅在 /api/quant 请求时由 app.js 动态加载。 */
export { QuantProviderError, createQuantProvider, QUANT_STOCKS } from './provider.js';
export {
  QuantError,
  isQuantError,
  QUANT_RANGE_BARS,
  QUANT_SYMBOLS,
  createQuantService,
  createDefaultQuantService,
} from './service.js';
export { createQuantHandlers, createQuantRouter, mountQuantRoutes } from './routes.js';
