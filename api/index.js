/**
 * Vercel Serverless 入口：复用 Express 应用。
 * 本地/生产（Render、Node）统一走 backend/server.js。
 */
import app from '../backend/app.js';

export default app;
