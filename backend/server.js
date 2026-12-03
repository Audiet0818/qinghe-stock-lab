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
const liveEnabled = process.env.QINGHE_LIVE !== '0';

const server = app.listen(port, host, () => {
  console.log(`[qinghe-api] 青禾行情 API: http://${host}:${port} · 默认 demo，?mode=live 走腾讯实时行情`);

  if (!liveEnabled || !liveApi?.enabled) {
    console.log('[qinghe-live] 实时采集已关闭（QINGHE_LIVE=0）');
    return;
  }

  // 启动后异步预热：先报价后日线，失败只记录，不影响 HTTP 服务。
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
  console.log(`[qinghe-api] 收到 ${signal}，正在关闭实时服务…`);
  try {
    await liveApi?.close();
  } catch (error) {
    console.warn('[qinghe-live] 关闭失败:', error?.message ?? error);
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
