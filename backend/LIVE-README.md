# live 行情后端（SQLite 缓存 + 采集任务）

实时行情只由腾讯公开接口提供，固定 8 支 A 股（`providers/tencent.js` 的 `ASTOCKS`）。live 服务负责 SQLite 缓存、单任务采集、按需刷新与定时调度；demo 路径完全不变。

- 运行环境：Node **>= 22.13**（当前验证 24.16.0），使用内置 `node:sqlite`，未新增任何依赖。
- 存储文件：默认 `stock-material/data/qinghe.sqlite`（相对仓库根目录）；目录不存在时自动创建。
- 生产/本地启动：`npm start`（即 `node backend/server.js`）。
- 测试：`node --test backend/tests/live*.test.js`；全量 `npm test`。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | HTTP 端口 |
| `HOST` | 不设置（监听全部地址） | 绑定地址 |
| `QINGHE_LIVE` | 未设置（启用） | `0` 时 server 不做启动预热、不启动定时器；数据接口仍在首次请求时懒加载，手动刷新可用。`createApp({live:false})` 才整体 503 |
| `QINGHE_DB_PATH` | `data/qinghe.sqlite` | SQLite 文件路径；`:memory:` 可用于临时进程 |
| `QINGHE_STORAGE_PERSISTENT` | 未设置 | Render 免费临时磁盘设为 `0`，状态展示“临时存储”；挂载持久盘后可移除此设置 |
| `QINGHE_LIVE_INTERVAL_SECONDS` | `300` | 定时采集间隔（秒），最小 5 |
| `QINGHE_QUOTE_TTL_SECONDS` | `60` | 报价缓存 TTL |
| `QINGHE_HISTORY_TTL_SECONDS` | `21600`（6h） | 日线缓存 TTL |

Serverless（Vercel / Lambda / Netlify / Cloudflare 等由环境变量识别）没有持久磁盘：未显式设置 `QINGHE_DB_PATH` 时使用 `os.tmpdir()/qinghe.sqlite`，状态里的 `storage.persistent=false`。实例回收后缓存丢失，属于预期行为。可以用显式 `QINGHE_DB_PATH` 指向挂载盘，但跨实例是否持久取决于平台；因此 serverless 下 `storage.persistent` 始终保守标记为 `false`。

## 路由与模式

`createApp()` 默认 `demo`：不加载 provider、不打开 SQLite、不启动任何定时器。只有请求显式带 `mode=live` 时才懒加载 live 服务；其他值返回 400 `INVALID_MODE`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/stocks?mode=live&query=` | 实时列表，8 项，带 `metadata.cache` |
| GET | `/api/stocks/:symbol?mode=live&range=1W|1M|3M|1Y` | 实时详情 |
| GET | `/api/health?mode=live` | live 健康检查；`asOf` 只放市场时间，抓取时间在 `metadata.fetchedAt` |
| GET | `/api/data/status` | 服务/存储/缓存/调度状态 |
| GET | `/api/data/jobs?limit=20` | 采集任务列表（倒序，最多 200） |
| POST | `/api/data/refresh` | 手动刷新，202 + 任务对象（`queued` 表示已排队） |

`/api/data/*` 与 mode 无关，始终是 live 管理接口（`createApp({live:false})` 时 503）。

### 响应形状

列表沿用原契约：`{ items, total, dataSource: "tencent", asOf, metadata: { cache, fetchedAt, provider } }`。

详情保持前端 `StockResponse`：

```json
{
  "stock": { "symbol": "600519", "name": "贵州茅台", "price": 1485, "marketCap": 1856371000000, "...": "15 个字段" },
  "history": [{ "date": "2026-12-03", "close": 1485 }],
  "range": "1Y",
  "dataSource": "tencent",
  "asOf": "2026-12-03T16:14:33+08:00",
  "metadata": { "cache": "hit", "fetchedAt": "2026-12-03T08:15:00.000Z", "provider": "tencent" },
  "historyMetadata": { "asOf": "2026-12-03", "fetchedAt": "2026-12-03T08:15:00.000Z", "provider": "tencent" }
}
```

- `asOf` 是上游市场时间；上游缺失时为 `null`，绝不用抓取时间冒充。抓取时间只在 `metadata.fetchedAt` / `historyMetadata.fetchedAt`。
- 上游缺失的数值（含 `marketCap`）原样 `null`，不补 0、不用流通市值替代。
- `historyMetadata` 为附加字段，前端可忽略。

### 202 任务生命周期

`POST /api/data/refresh`：

- 空 body、`{}`、`{"symbols":[]}` → 刷新全部 8 支；`{"symbols":["600519"]}` → 只刷新指定代码。
- 非数组 `symbols` → 400 `INVALID_SYMBOLS`；未知代码/非字符串 → 400 `INVALID_SYMBOL`；JSON 数组 body → 400 `INVALID_SYMBOLS`；坏 JSON → 400 `INVALID_JSON`。
- 无任务执行时 → 立即启动，202 `{ "job": {...}, "merged": false, "queued": false }`；服务内部返回值带 `promise` 供进程内调用方等待，HTTP 响应不含该字段。
- 已有任务执行时：
  - 当前是 `manual` 任务、已覆盖本次全部 symbols 且同样强制日线 → 直接合并，202 返回同一任务，`merged: true, queued: false`。
  - 其他情况（当前任务是 on-demand/scheduled/startup，或请求了未覆盖的股票）→ 进入**唯一待执行队列**，立即 202 返回新任务，`status: "queued", queued: true`；同一时刻再次请求会合并进这个队列任务（`merged: true`，任务行 `requestedSymbols` 取并集），不会产生并行采集。当前任务结束后队列任务自动开始，`status` 变为 `running`，并真正执行 `forceHistory`。
  - POST 绝不等待当前大任务结束，避免阻塞 HTTP。
- 任务状态：`queued` → `running` → `success` / `partial` / `failed`，行持久化在 SQLite，重启后仍可查。前端轮询时应把 `queued` 视作进行中。
- 任务表只保留最近 200 条（`maxJobWindow`），完成后自动裁剪。
- 计数单位：`successCount` / `failureCount` 按“请求股票”计——任一环节失败即记入失败，`successCount + failureCount = 请求股票数`；`quoteCount` 是写入的报价行数，`historyCount` 是写入的日线点数，两者单位不同，不要相加。`error` 记录首个上游错误。

## 缓存与调度

- 报价 TTL 60s、日线 TTL 6h；列表只补报价，详情补报价 + 缺失日线。
- 手动刷新强制抓日线；启动预热与定时任务只补缺失/过期日线。
- 同一时刻只有一个采集任务；同股并发请求等待在途任务，不重复采集。
- 上游失败：无缓存 → 502 `LIVE_UPSTREAM_UNAVAILABLE`（带 `Retry-After`）；有旧缓存 → 返回旧数据并标记 `cache: "stale"`；失败结果缓存 15s，避免打爆上游。
- 批量报价成功但缺少个别股票（停牌/无报价）时，对缺失代码单独记 `quote:<symbol>` 失败 15s，成功返回的代码不受影响并清除各自记录；完整列表仍因缺数据返回 502（不做静默降级），详情只受对应代码的负缓存影响。
- `scheduler.enabled` 表示 `startScheduler()` 是否启用（关闭后为 false），执行任务的瞬间也保持 true；`scheduler.queued` 表示是否有待执行任务。
- `cache.hitRate` 是 **0..1 比例**（4 位小数），前端展示时 ×100。
- `server.js` 启动时执行一次 `prewarm()` 并开启 `startScheduler()`；`createApp()` 不启动任何定时器，测试不会自动采集。

`close()` 幂等：清定时器 → 把尚未开始的排队任务标记为 `failed`（`error` 以 `PROCESS_SHUTDOWN:` 开头）→ 等待在途任务 → 关库。测试与 `server.js` 的 SIGINT/SIGTERM 都走它。

### 进程重启恢复

服务初始化时会把数据库里遗留的 `status='running'` 或 `'queued'` 任务标记为 `failed`，`error` 以 `PROCESS_RESTART:` 开头，`finishedAt` 为本次启动的真实时间；已完成任务不受影响，新任务从 `running` 正常开始。硬中断后不会永久显示“采集中”或“排队中”。

## 代码结构

- `live/config.js`：env 解析、SQLite 路径、serverless 兜底
- `live/store.js`：node:sqlite 建表/读写/WAL/裁剪，报价、日线、任务、状态
- `live/provider-adapter.js`：provider 校验与缺省导出兼容，数值 null 语义
- `live/service.js`：TTL、单任务门闩、待执行队列、按需/手动/启动/定时采集、close；导出 `whenIdle()` 等待队列清空
- `live/routes.js`：HTTP 参数校验与响应整形
- `live/index.js`：`createLiveService` / `createDefaultLiveService` / `createLiveHandlers`
- `app.js`：demo 默认、mode 校验、live 懒加载、`app.locals.liveApi.close()`
- `server.js`：启动预热 + 定时 + 优雅关闭

## 与 UPGRADE-SPEC 的差异

- 固定 A 股为 **8 支**（spec 原文写 9 支是误计，实际样本是 8 A + 3 US + 1 HK）。
- 详情额外提供 `historyMetadata`；健康检查额外提供 `metadata`。均为新增字段，不改变既有字段语义。
- 任务计数按请求股票统计（见上），不复用报价行数当成功数。
