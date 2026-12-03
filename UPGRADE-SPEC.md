# 青禾行情 · 真实数据升级契约（2026-12-03）

## 目标与边界
保留当前小圆角浅色 Material UI 和全部演示接口/49项测试；新增真实 A 股采集、清洗、SQLite、缓存、周期任务与数据中心。真实模式不以 Mock 冒充上游结果，演示模式独立。优先腾讯财经公开行情和日线接口，需实际网络验证；按数据源实际时间显示，不人工改写时间/价格。禁止提交或推送。

## 文件分工
- provider 子任务仅写 backend/providers/**、backend/tests/providers.test.js、evidence/provider-probe.*。
- live-backend 子任务仅写 backend/live/**、backend/app.js、backend/server.js、backend/tests/live*.test.js、backend/LIVE-README.md。保留 backend/data/stocks.js 和原测试；不动 api/index.js，除非向 lead 提交理由。
- live-frontend 子任务仅写 frontend/**（不安装依赖、不构建）；lead 负责最终构建。
- lead 负责根配置、UPGRADE-SPEC.md、报告与文档、实际验收、运行服务、最终包。

## Provider 模块 backend/providers/tencent.js
导出 ASTOCKS（8支现有6位A股股票，metadata: symbol,name,exchange,sector,currency,description）；providerInfo={id:"tencent",name:"腾讯财经",quoteUrl:"https://qt.gtimg.cn",historyUrl:"https://proxy.finance.qq.com"}。
导出异步 fetchQuotes(symbols, {signal}={}) -> Array<{stock,asOf,provider:"tencent"}>；fetchQuote(symbol,{signal}={}) -> 单个同型；fetchHistory(symbol,{signal}={}) -> {history:[{date,close}],asOf,provider:"tencent"}。stock 保持旧 StockDetail 全字段；quote中的price/previousClose/open/high/low/volume/marketCap/change/changePercent全为经验证真实数值，成交量统一股、市值统一元。如源确实缺字段可用null而非编造值并及时告诉其他agent。历史拉取约320条，清洗为日期升序、唯一有效正数收盘价；短区间由服务层切片。支持本地 fixture 单测和依赖注入 fetch，网络超时 <=8s，总重试最多1次，错误带 code，不输出HTML堆栈给用户。不得绕过登录或验证码。先用真正HTTP验证接口；失败记录证据，尝试同一公开数据源的正常可达入口并告知lead。

## 模式与原 API 兼容
旧 /api/health、/api/stocks、/api/stocks/:symbol 无mode时保持原演示语义与字段（mock）。mode=demo 同旧语义；mode=live 查询真实服务。mode非法400。真实stock返回相同字段结构，外层dataSource="tencent"，asOf为实际行情时间，可增 metadata={cache:"hit"|"miss"|"stale",fetchedAt,provider:"tencent"}。quote与历史各自保留市场时间；历史日线和盘中报价无需强行数值相同。1W/1M/3M/1Y按最后5/22/66/252条真实交易日切片；不足时按实际条数。空库请求真正采集，失败502结构化错误；已有缓存可返回缓存并明确stale，不自动转Mock。

## 服务/存储
使用内置 node:sqlite（当前Node24可用，最低Node22.13），同步轻量DB。默认 data/qinghe.sqlite，可用QINGHE_DB_PATH覆盖；serverless按/tmp且不得声称永久存储。SQLite保存quotes/history/jobs，upsert去重及事务；可重启恢复。provider依赖注入便于离线测试。quotes TTL60秒、历史TTL6小时；同股票并发请求合并，缓存统计hits/misses/hitRate。定时采集默认300秒，最多一任务运行；startup后台预热，server启动时启用，createApp测试时不自动起定时器。调度timer.unref与关闭回收，job异常落库。quotes用fetchQuotes一次获取8支；历史最多2并发。服务不接受任意外部URL，仅固定8支可识别股票。

## 数据中心 HTTP 契约
GET /api/data/status -> {provider:providerInfo,storage:{engine:"SQLite",persistent:boolean,stocks:number,quotes:number,historyPoints:number,jobs:number},cache:{quoteTtlSeconds:60,historyTtlSeconds:21600,hits:number,misses:number,hitRate:number},scheduler:{enabled:boolean,intervalSeconds:300,nextRunAt:string|null,isRunning:boolean},lastSuccessAt:string|null,lastAttemptAt:string|null,observedAt:string}。stocks=实际纳入的股票数；quotes已存报价数；historyPoints已存历史点数。
GET /api/data/jobs?limit=20 -> {items:Job[],total:number}。Job={id:string,type:"manual"|"scheduled"|"startup"|"on-demand",status:"running"|"success"|"partial"|"failed",startedAt:string,finishedAt:string|null,requestedSymbols:string[],successCount:number,failureCount:number,quoteCount:number,historyCount:number,durationMs:number|null,error:string|null}。
Job 的 successCount/failureCount 按请求股票唯一统计，quoteCount 为报价行数，historyCount 为日线点数。健康检查 metadata.fetchedAt 为采集时间，asOf 仅为市场时间；详情可附加 historyMetadata 表明日线时间。

POST /api/data/refresh JSON {symbols?:string[]} -> HTTP202 {job:Job}。省略symbols=全部A股；未知symbol400；最多一任务运行，重复触发返回当前运行任务。作业异步运行，前端轮询状态；错误结构与原API一致。

## 前端
新增全局 数据模式切换：真实行情（默认）/演示样本，localStorage保存，所有行情/health请求携带mode。切换取消旧请求、清理旧详情状态，自选在live模式仅展示支持的A股（已有港美股可标识仅演示或按模式独立存储）。真实页面不再写固定样本/假日期/随机工作日假设；行情来源/更新时间取响应。失败显示简洁业务状态与重试入口，真实、缓存、演示标识清楚，空态友好。加入第4导航“数据中心”(#/data)，移动4项不溢出。显示provider/SQLite行数/cache命中率/最近成功/下一采集时间、任务表、手动采集按钮、5秒轮询。维持主卡12px、输入10px、按钮导航8px、标签6px；状态点圆形。关于页解释真实采集链路而非仅固定样本。不得添加防御性文案。

## 验收
离线回归原49项继续过；新增parser、清洗、SQLite重启持久化、TTL/并发合并/失败缓存/任务状态/模式接口测试；真实网络至少1支A股报价和历史成功，保留源与实际数值证据。浏览器验证模式切换、数据中心手动刷新完整生命周期、任务记录、移动端小圆角与无溢出；报告仅写实际指标。
