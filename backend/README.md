# 青禾行情 · 后端 API

固定样本的只读行情 API，为「青禾行情」前端提供列表、搜索、详情与健康检查。
所有价格、成交量、市值都是人工设定的演示数据，**不接真实行情，也不伪装成实时数据**。

- 运行时：Node.js >= 22（ESM），Express 5.1.0
- 依赖：`express`、`cors`，统一由仓库根 `package.json` 管理
- 本目录**没有**独立的 `package.json`，请勿在 `backend/` 下执行 `npm install`

## 目录结构

```text
stock-material/
├─ backend/
│  ├─ app.js              # createApp() + 默认 app 导出
│  ├─ server.js           # 读取 PORT/HOST 后 listen
│  ├─ data/stocks.js      # 12 只固定样本与确定性历史序列
│  ├─ tests/              # node:test，真实 HTTP，不依赖 supertest
│  └─ README.md
├─ api/
│  └─ index.js            # Vercel Serverless 入口：export default app
├─ frontend/dist/         # 生产构建产物，由 Express 托管（可不存在）
└─ package.json           # 根依赖与脚本
```

## 本地运行

在 `stock-material/` 下：

```bash
npm install        # 安装根依赖（含 express、cors）
npm run dev        # 等同 node backend/server.js，默认 http://localhost:8787
npm start          # 生产启动，同一入口
npm test           # node --test backend/tests/*.test.js
```

前端开发时由 Vite 代理 `/api` 到 `http://localhost:8787`；生产环境由同一个 Express 进程托管 `frontend/dist`。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 监听端口；非法值回退为 8787 并打印告警 |
| `HOST` | `0.0.0.0` | 监听地址；本机调试可设 `127.0.0.1` |
| `CORS_ORIGIN` | `*` | `*` 或逗号分隔白名单，如 `http://localhost:5173,http://127.0.0.1:4173` |
| `STATIC_DIR` | `frontend/dist` | 静态目录；相对路径按进程工作目录解析 |
| `SERVE_STATIC` | 开启 | 设为 `false` 时只提供 API，不挂载静态托管 |

## API 契约

统一返回 `application/json; charset=utf-8`，`/api/**` 响应带 `Cache-Control: no-store`。
统一快照时间 `asOf = 2026-12-02T15:00:00+08:00`，`dataSource = "mock"`。

### GET /api/health

```json
{
  "status": "ok",
  "service": "qinghe-api",
  "dataSource": "mock",
  "asOf": "2026-12-02T15:00:00+08:00"
}
```

### GET /api/stocks?query=

`query` 可省略、可为空串；按股票代码或名称做**不区分大小写的包含匹配**，前后空格忽略，中文可部分匹配（如「茅台」「银行」「腾讯」）。

```json
{
  "items": [
    {
      "symbol": "600519",
      "name": "贵州茅台",
      "exchange": "SSE",
      "sector": "白酒",
      "currency": "CNY",
      "price": 1685.2,
      "change": 17.2,
      "changePercent": 1.03
    }
  ],
  "total": 1,
  "dataSource": "mock",
  "asOf": "2026-12-02T15:00:00+08:00"
}
```

无匹配时返回 `200` 与 `items: []`、`total: 0`，不视为错误。

### GET /api/stocks/:symbol?range=

`range` 取 `1W`｜`1M`｜`3M`｜`1Y`，缺省为 `1M`；**大小写敏感**，`1w`、`2W`、`5Y`、空串都会得到 400。

```json
{
  "stock": {
    "symbol": "600519",
    "name": "贵州茅台",
    "exchange": "SSE",
    "sector": "白酒",
    "currency": "CNY",
    "price": 1685.2,
    "previousClose": 1668,
    "open": 1669.77,
    "high": 1709.11,
    "low": 1657.47,
    "volume": 3091600,
    "marketCap": 2117000000000,
    "change": 17.2,
    "changePercent": 1.03,
    "description": "高端酱香型白酒龙头……"
  },
  "history": [
    { "date": "2026-11-03", "close": 1682.99 },
    { "date": "2026-11-04", "close": 1693.54 }
  ],
  "range": "1M",
  "dataSource": "mock",
  "asOf": "2026-12-02T15:00:00+08:00"
}
```

`history` 只含工作日，升序排列，最后一个交易日固定为 `2026-12-02`，且最后一点收盘价等于 `stock.price`。各区间样本数：

| range | 样本数 | 序列起点（含） |
| --- | --- | --- |
| `1W` | 5 | 2026-11-26 |
| `1M` | 22 | 2026-11-03 |
| `3M` | 66 | 2026-09-02 |
| `1Y` | 252 | 2025-12-16 |

短区间是 1Y 序列的**尾部切片**，同一日期在不同区间里的收盘价完全一致。

### 错误响应

| 状态 | code | message | 触发场景 |
| --- | --- | --- | --- |
| 400 | `INVALID_RANGE` | 请选择 1W、1M、3M 或 1Y | `range` 不在白名单 |
| 404 | `STOCK_NOT_FOUND` | 没有找到该股票，试试其他代码或名称 | 代码不存在 |
| 404 | `NOT_FOUND` | 接口不存在 | 未知 `/api/**` 路径或方法 |
| 404 | `NOT_FOUND` | 资源不存在 | 静态托管关闭/缺文件时的非 API 路径 |
| 500 | `INTERNAL_ERROR` | 服务开小差了，请稍后再试 | 未捕获异常 |

错误体固定为 `{ "error": { "code": "...", "message": "..." } }`。
区间校验先于股票查询：`/api/stocks/999999?range=2W` 返回 400 而非 404。

## 固定样本与确定性

12 只股票（顺序即列表默认顺序）：

| 代码 | 名称 | 交易所 | 行业 | 币种 | 现价 |
| --- | --- | --- | --- | --- | --- |
| 600519 | 贵州茅台 | SSE | 白酒 | CNY | 1685.2 |
| 000001 | 平安银行 | SZSE | 银行 | CNY | 11.62 |
| 300750 | 宁德时代 | SZSE | 动力电池 | CNY | 258.4 |
| 600036 | 招商银行 | SSE | 银行 | CNY | 39.85 |
| 601318 | 中国平安 | SSE | 保险 | CNY | 52.3 |
| 000858 | 五粮液 | SZSE | 白酒 | CNY | 142.6 |
| 002594 | 比亚迪 | SZSE | 新能源汽车 | CNY | 285.9 |
| 600900 | 长江电力 | SSE | 电力 | CNY | 28.74 |
| AAPL | Apple | NASDAQ | 消费电子 | USD | 241.35 |
| MSFT | Microsoft | NASDAQ | 软件与云 | USD | 428.9 |
| NVDA | NVIDIA | NASDAQ | 半导体 | USD | 138.65 |
| 00700 | 腾讯控股 | HKEX | 互联网 | HKD | 402.6 |

生成规则（`backend/data/stocks.js`）：

1. 以 `symbol` 做 FNV-1a 哈希，接 `mulberry32` 得到纯函数随机源，**不读取当前时间、随机数种子或网络**。
2. 从 `2026-12-02` 向前跳过周末，取 252 个交易日；由 `price` 反推每日收盘并四舍五入到分。
3. 序列末位等于 `price`，倒数第二位等于 `previousClose`，因此 `change = price - previousClose` 与 `changePercent` 自洽。
4. 每日 `open/high/low/volume` 由「代码 + 日期」派生，且始终满足
   `high >= max(open, price)`、`low <= min(open, price)`、`volume > 0`。
5. 返回值全部新建或冻结，调用方修改响应对象不会污染后续请求。

任意进程、任意次请求、任意并发顺序得到的 JSON 字节一致；测试里有跨实例与 48 并发比对。

## CORS

- 默认 `Access-Control-Allow-Origin: *`，允许 `GET/HEAD/OPTIONS`，预检返回 `204`，`maxAge=600`。
- 设置 `CORS_ORIGIN` 白名单后，命中回显具体 Origin 并带 `Vary: Origin`；未命中不返回 ACAO 头，请求本身照常响应。
- 不启用 credentials，接口不读 Cookie。

## 静态托管与 SPA fallback

`SERVE_STATIC` 未关闭时，`app.js` 会挂载：

1. `express.static(staticDir, { index: false })` 返回真实静态文件；
2. 对 `GET/HEAD` 的非 `/api` 路径，若 `index.html` 存在则 `sendFile` 回落；
3. 其余路径交给统一 JSON 404。

`/api/**` 的 404 在静态层之前处理，所以未知接口不会被 SPA 吞掉，`POST /any` 也不会拿到 HTML。
静态中间件在启动时即挂载，`frontend/dist` 在进程启动之后才构建出来也能立即生效。

## Vercel 入口

`api/index.js` 只做一件事：

```js
import app from '../backend/app.js';
export default app;
```

Vercel 的 rewrite 会把原路径折叠进入口，因此入口需要把路径还回来。仓库根 `vercel.json` 的 API 规则应为：

```json
{
  "source": "/api/:path*",
  "destination": "/api/index.js?__path=:path*"
}
```

`app.js` 中的 `restoreApiUrl` 中间件会：

- 识别入口路径 `/api`、`/api/index`、`/api/index.js`、`/index` 以及 `/api/index.js/...` 后缀；
- 取最后一个 `__path` 重建 `/api/<path>`，并删除该内部参数；
- 原样保留 `range`、`query` 等业务参数；
- 过滤控制字符、反斜杠、`..`、`?`、`#`，恶意 `__path` 只会得到 404，不会目录穿越或 500。

SPA 规则建议写成 `"source": "/((?!api(?:/|$)).*)", "destination": "/index.html"`，避免把裸 `/api` 也回落到前端。
若平台对入口文件的路由是扩展名无关的，`destination` 用 `/api/index?__path=:path*` 或 `/api?__path=:path*` 亦可，中间件对三者都兼容。

## 测试

```bash
npm test
```

- `node:test` + `node:assert/strict` + 原生 `fetch`，**不使用 supertest**；
- 每个用例用 `app.listen(0, '127.0.0.1')` 起临时端口，走真实 HTTP 与真实请求头；
- 当前 **49 tests / 11 suites 全绿**，约 0.5s。

覆盖点：

- 健康检查字段与 `no-store`；
- 列表 12 只、字段顺序、空 query 等价；
- 搜索的大小写、数字前缀、中文部分匹配、英文名、空格、未知代码/符号/emoji、空串；
- 详情默认区间、四区间长度与工作日、升序、截止日期、字段顺序、盘口与涨跌数值自洽、1W 与 1Y 尾部一致；
- 404/400 精确错误体和优先级、未知 API 的多种方法；
- CORS 默认 `*`、预检 204、白名单回显与未命中；
- 静态文件、深链接 fallback、`/api` 不落 SPA、启动后生成 dist、缺 dist 仍 JSON 404；
- Vercel `__path` 还原（保留 range/query、后缀、恶意输入）；
- 串行重复、跨实例、48 并发字节一致、响应对象不被污染。

## 边界

只读演示服务：没有数据库、鉴权、写入接口或外部行情调用；不做限流与持久化。
修改样本只需编辑 `backend/data/stocks.js` 的 `FIXTURES`，历史序列会随 symbol 自动重算。
