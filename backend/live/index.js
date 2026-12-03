/**
 * live 层入口：显式导出 createLiveService / createDefaultLiveService / close 语义。
 * app.js 与 server.js 通过这里懒加载，默认 demo 路径不会触碰 SQLite 与网络。
 */
import { createLiveService } from './service.js';
import { createLiveHandlers } from './routes.js';
import { loadDefaultProvider, normalizeProvider } from './provider-adapter.js';
import { resolveLiveConfig } from './config.js';
import { LiveError } from './errors.js';

export { createLiveService, createLiveHandlers, resolveLiveConfig, LiveError };

/** 加载 production provider（腾讯财经）后创建服务；测试直接传 options.provider。 */
export async function createDefaultLiveService(options = {}) {
  const provider = options.provider
    ? normalizeProvider(options.provider)
    : await loadDefaultProvider();
  return createLiveService({ ...options, provider });
}

export default { createLiveService, createDefaultLiveService, createLiveHandlers };
