import app from './app.js';

const DEFAULT_PORT = 8787;

function resolvePort(rawPort) {
  if (rawPort === undefined || rawPort === '') {
    return DEFAULT_PORT;
  }
  const parsed = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    console.warn(`[qinghe-api] PORT="${rawPort}" 无效，回退到 ${DEFAULT_PORT}`);
    return DEFAULT_PORT;
  }
  return parsed;
}

const port = resolvePort(process.env.PORT);
const host = process.env.HOST || '0.0.0.0';
const liveApi = app.locals.liveApi;
const intelApi = app.locals.intelApi;
const quantApi = app.locals.quantApi;
const liveEnabled = process.env.QINGHE_LIVE !== '0';

const server = app.listen(port, host, () => {
  console.log(`[qinghe-api] 青禾行情 API: http://${host}:${port} · 默认 demo，?mode=live 走腾讯实时行情`);

  if (!liveEnabled) {
    console.log('[qinghe-live] 实时采集已关闭（QINGHE_LIVE=0）');
    console.log('[qinghe-intel] 场外信息采集已关闭（QINGHE_LIVE=0）');
    return;
  }

  // 启动后异步预热：先报价后日线，失败只记录，不影响 HTTP 服务。
  if (liveApi?.enabled) {
    liveApi.getService()
      .then((service) => {
        service.startScheduler();
        const { job, promise } = service.prewarm();
        console.log(
          `[qinghe-live] 启动预热任务 ${job.id} 已排队；定时采集间隔 ${service.config.intervalSeconds}s；数据库 ${service.config.dbPath}`,
        );
        if (promise) {
          return promise.then((finished) => {
            console.log(
              `[qinghe-live] 预热完成：${finished.status} · 报价 ${finished.quoteCount} · 日线 ${finished.historyCount}`,
            );
          });
        }
        return undefined;
      })
      .catch((error) => {
        console.warn('[qinghe-live] 实时服务初始化失败:', error?.message ?? error);
      });
  }

  // 场外信息独立预热 600519 / 300750，并启动 TTL 复用型定时采集。
  if (intelApi?.enabled) {
    intelApi.getService()
      .then((service) => {
        service.startScheduler();
        const warm = service.prewarm();
        if (!warm.job) {
          console.log(
            `[qinghe-intel] 600519 / 300750 缓存仍新鲜，跳过启动预热；定时采集间隔 ${service.config.intervalSeconds}s；数据库 ${service.config.dbPath}`,
          );
          return undefined;
        }
        console.log(
          `[qinghe-intel] 启动预热任务 ${warm.job.id} 已排队；定时采集间隔 ${service.config.intervalSeconds}s；TTL ${service.config.ttlSeconds}s；数据库 ${service.config.dbPath}`,
        );
        if (warm.entry?.done) {
          return warm.entry.done.then((finished) => {
            console.log(
              `[qinghe-intel] 预热完成：${finished?.status ?? 'unknown'} · 成功 ${finished?.successCount ?? 0} · 失败 ${finished?.failureCount ?? 0} · 入库 ${finished?.itemCount ?? 0}`,
            );
          });
        }
        return undefined;
      })
      .catch((error) => {
        console.warn('[qinghe-intel] 场外信息服务初始化失败:', error?.message ?? error);
      });
  }
});

server.on('error', (error) => {
  console.error('[qinghe-api] 启动失败:', error.message);
  process.exitCode = 1;
});

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`[qinghe-api] 收到 ${signal}，正在关闭行情、场外信息与量化服务…`);
  const closers = [
    ['qinghe-live', liveApi],
    ['qinghe-intel', intelApi],
    ['qinghe-quant', quantApi],
  ];
  for (const [name, api] of closers) {
    try {
      await api?.close();
    } catch (error) {
      console.warn(`[${name}] 关闭失败:`, error?.message ?? error);
    }
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    shutdown(signal);
  });
}

export { server };
