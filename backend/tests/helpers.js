import { once } from 'node:events';

/**
 * 用真实 HTTP 启动 Express 应用（随机端口），不使用 supertest。
 * 所有断言都走网络栈，覆盖 CORS、静态托管与 404 行为。
 */
export async function startTestServer(app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    server,
    async request(pathname, init) {
      const response = await fetch(`${baseUrl}${pathname}`, init);
      const text = await response.text();
      let body = null;
      if (text !== '') {
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
      }
      return { response, text, body };
    },
    async close() {
      server.closeAllConnections?.();
      if (!server.listening) {
        return;
      }
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

export function round2(value) {
  return Math.round((value + Math.sign(value || 1) * Number.EPSILON) * 100) / 100;
}

export function assertWeekday(date) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6;
}
