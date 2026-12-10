/** 场外信息模块入口：默认工厂 + HTTP handlers + store/错误类型。 */
export {
  createIntelService,
  createDefaultIntelService,
  CORE_STOCKS,
  resolveQuery,
} from './service.js';
export { createIntelHandlers } from './routes.js';
export { openIntelStore, openStore } from './store.js';
export { IntelError, isIntelError } from './errors.js';
