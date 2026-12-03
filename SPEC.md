# 青禾行情 · Stage 1 contract

## Product
A calm Chinese stock explorer with Google Material 3 light UI: cream-white background, blue primary, sage accents, rounded cards, generous whitespace. Brand 青禾行情 / QINGHE. No dark finance style, no defensive/disclaimer copy. Be precise: data source label 模拟行情 · 固定样本. Prices are fixture data, never pretend live.

## Architecture
React 19 + Vite + MUI frontend in frontend/. Express ESM backend in backend/. Root package.json is owned by lead. Node >=22. npm root scripts install/build/start/dev/test. Production Express serves frontend/dist plus /api, development Vite proxies /api to localhost:8787. Default web port 8787. Native SVG line chart, avoid chart dependencies.

## HTTP contract
GET /api/health -> {status:"ok",service:"qinghe-api",dataSource:"mock",asOf:"2026-12-02T15:00:00+08:00"}
GET /api/stocks?query= -> {items:[{symbol,name,exchange,sector,currency,price,change,changePercent}],total:N,dataSource:"mock",asOf:"..."}. Query supports case-insensitive symbol, Chinese name; empty returns all. Include at least 12 stocks with 600519 贵州茅台, 000001 平安银行, 300750 宁德时代, 600036 招商银行, 601318 中国平安, 000858 五粮液, 002594 比亚迪, 600900 长江电力, AAPL Apple, MSFT Microsoft, NVDA NVIDIA, 00700 腾讯控股.
GET /api/stocks/:symbol?range=1W|1M|3M|1Y -> {stock:{symbol,name,exchange,sector,currency,price,previousClose,open,high,low,volume,marketCap,change,changePercent,description},history:[{date,close}],range,dataSource:"mock",asOf:"..."}. Default range=1M; 1W=5,1M=22,3M=66,1Y=252 weekday samples ending 2026-12-02, deterministic and final close matches stock.price. high>=max(open,price),low<=min(open,price), change=price-previousClose. Unknown symbol 404 {error:{code:"STOCK_NOT_FOUND",message:"没有找到该股票，试试其他代码或名称"}}. Invalid range 400 {error:{code:"INVALID_RANGE",message:"请选择 1W、1M、3M 或 1Y"}}.

## UX
Desktop left navigation (行情概览/自选清单/关于项目), date/source chip; main search input + submit, example chips; default 600519; stock name and big price, daily movement, range toggles and SVG price chart, metrics grid, searchable stock list and watchlist. Full search fetches backend; card click fetches detail; all menus and buttons work. localStorage watchlist persists, sensible empty states. Mobile <=400px no horizontal overflow, accessible labels and keyboard, loading/error UI. About page explains architecture/data/workflow, not warnings. Dates should show fixture asOf, no pseudo-live badges.

## Ownership
frontend agent: frontend/** only (including own package.json/lock), no root changes.
backend agent: backend/**, api/** only, tests via node:test inside backend/tests/.
report agent: report/** only; copy template font assets if useful.
lead: root scripts/config/docs/integration/evidence/deploy and final verification. No git commit/push absent user request.
