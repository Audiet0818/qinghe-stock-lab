# 青禾行情 · 最终提交清单（阶段 3 量化看板版）

- 姓名：张洋瀛
- 学号：2023212365
- 指导教师：李润楠
- 代码仓库：https://github.com/Audiet0818/qinghe-stock-lab
- 最新提交：main 分支（阶段 3：真实 A 股量化交互看板；阶段 2 基线 b7058ea）
- 在线访问：https://qinghe-stock-lab.onrender.com/
- 最终一页报告：[main.pdf](report/main.pdf)｜LaTeX 源文件：[main.tex](report/main.tex)
- 运行说明：[README.md](README.md)｜验收记录：[ACCEPTANCE.md](ACCEPTANCE.md)｜量化契约：[QUANT-SPEC.md](QUANT-SPEC.md)

## 在线页面直达

| 页面 | 地址 |
| --- | --- |
| 行情概览（搜索、量化K线、分时、指标与对比） | https://qinghe-stock-lab.onrender.com/#/market |
| 个股详情（贵州茅台） | https://qinghe-stock-lab.onrender.com/#/market/600519 |
| 场外情报（7 源雷达、情感与传导链） | https://qinghe-stock-lab.onrender.com/#/intel |
| 数据中心（数据源、清洗、任务记录） | https://qinghe-stock-lab.onrender.com/#/data |
| 自选清单 | https://qinghe-stock-lab.onrender.com/#/watchlist |
| 关于项目（采集/清洗/存储/接口架构） | https://qinghe-stock-lab.onrender.com/#/about |
| 服务健康 / 信号雷达接口 | https://qinghe-stock-lab.onrender.com/api/health?mode=live 、 https://qinghe-stock-lab.onrender.com/api/intel/radar |
| 量化日K / 分时接口 | https://qinghe-stock-lab.onrender.com/api/quant/600519?range=3M 、 https://qinghe-stock-lab.onrender.com/api/quant/600519/intraday |

## 阶段 2 进阶能力（对应提交 b7058ea）

1. **7 个真实场外信息源**：东方财富财经新闻、巨潮公告、东财公告、东财研报、新浪财经 7×24 全球电报、东方财富 7×24 快讯、东方财富股吧热议。`GET /api/intel/radar` 聚合返回每条源的 ok / count / durationMs / statusCode，失败源单独降级不阻断整体。
2. **6 大特殊场外因素**：政要与地缘 `geopolitics`、宏观与央行 `macro_policy`、产业链事件 `industry_event`、大宗与外盘 `commodity_fx`、股吧与舆情 `social_sentiment`、治理与监管 `governance_reg`；每条情报给出主因素与命中因素列表，并汇总因素维度的条数与平均分。
3. **可解释金融情感**：金融情感词典按标题 1.4×、正文 1.0× 加权，6 字符窗口内处理否定反转，程度副词与转折做强度缩放，输出 score / confidence / intensity 与 bullish / bearish / neutral / mixed 四类标签，分歧样本标为 mixed 而不强行单向。
4. **板块传导链**：实体抽取（公司、政要、机构）→ 触发事件类型 → 受影响板块、关联标的、方向与影响说明，把"一个情绪分数"升级为可追溯的传导解释（例：关税表态 → 半导体/算力/国产替代/军工 → 300750）。
5. **全球信号雷达界面**：热度 / 相关性 / 最新三种排序，原始文本与清洗文本并排对照，个股情感面板，全市场情绪概览与因素分布；1440px 与 400px 两档宽度零横向溢出。
6. **结构化持久化与调度**：`intel_items` / `intel_queries` / `intel_jobs` 三表 WAL 模式，用 `PRAGMA table_info` 做增量 ALTER 迁移（新增 sentiment_json / score / label 与 factors_json），TTL 600s 缓存 + 每 900s 定时采集 + 手动刷新 202 异步任务。

## 验收数据（实测，2026-12-10）

- **后端测试**：`npm test` → 188 tests / 16 suites / 188 pass / 0 fail（duration 2202.5ms）。
- **前端构建**：阶段 2 为 973 modules；阶段 3 最终为 986 modules。`frontend/dist` 是 Git 忽略的构建产物，完整交付包会附带最新 dist；Git 检出后按 README 执行前端依赖安装与 `npm run build` 即可重建。
- **本机实网验收**（[evidence/signal-acceptance.json](evidence/signal-acceptance.json)，2026-12-10T13:52:13Z）：`/api/intel/radar` 返回 25 条，原始 48 / 清洗 48 / 跨源去重 1 / 入库 47；分类新闻 12、7×24 快讯 23、股吧 12（该时段公告与研报上游为空）；情绪 多 7 / 空 11 / 中性 25 / 分歧 4，全场 -3 中性。
- **云端实网验收**（[evidence/cloud-signal-acceptance.json](evidence/cloud-signal-acceptance.json)，2026-12-10T13:55:06Z）：在 https://qinghe-stock-lab.onrender.com 上 radar 25 条、耗时 3.6s，4 个有内容的信息源全部 200（新浪 121ms、东财快讯 3011ms、股吧 246ms、财经新闻 66ms）；全场 -2 中性；头条信号「特朗普300%关税施压,三星、SK海力士陷入两难」score -71（bearish），命中 `geopolitics` + `industry_event`，传导至半导体 / AI 算力 / 国产替代 / 军工与 300750。
- **证据截图**：[signal-radar-desktop.png](evidence/signal-radar-desktop.png)、[signal-trump-huang.png](evidence/signal-trump-huang.png)、[market-600519-sentiment.png](evidence/market-600519-sentiment.png)、[data-center-7sources.png](evidence/data-center-7sources.png)、[signal-radar-mobile.png](evidence/signal-radar-mobile.png)。

## 阶段 3 量化能力

1. **真实 OHLCV 与分时**：前复权日线一次返回 320 根完整历史，字段含开、高、低、收、量；腾讯 proxy → 腾讯 web → 腾讯 ifzq → 新浪 raw+qfq.js → 东方财富 fqt=1 顺序回退，实际来源随 metadata 返回；新浪 OHLC 按 `raw/factor` 复权、成交量由股转为手。分时按当日累计成交额 ÷（累计成交量 × 100）计算成交均价，同时保留每点增量。
2. **规范交互图表**：Lightweight Charts 5.4.0 实现蜡烛图、独立成交量窗格、MA/BOLL 叠加、MACD/RSI 副图、分时与上证指数归一化对比；支持十字光标、滚轮/触摸缩放、拖动和指标开关。
3. **后端量化计算**：MA5/20/60、量 MA5/20、MACD(12,26,9)、Wilder RSI14、BOLL(20,2σ) 均在完整历史上计算，再按 1W/1M/3M/1Y 截取 5/22/66/252 根；异常量和涨跌停信号在页面可见。
4. **可复核数据链路**：独立验收程序另写指标实现逐项复算，历史 OHLCV 按 metadata 中的实际来源独立复核；真实 API 验收见 [quant-acceptance.json](evidence/quant-acceptance.json)，原始字段样本见 [quant-source-sample.json](evidence/quant-source-sample.json)。
5. **缓存与旧功能隔离**：量化内存 TTL/单飞缓存独立于 SQLite 行情与情报存储；指数、资金分别降级；真实模式显示新看板，演示模式继续使用原折线且不请求量化接口。
6. **回归**：2026-12-17 根智能体执行最终 322 tests / 26 suites，322 pass / 0 fail；前端 TypeScript 与 Vite 构建通过（986 modules）。量化五源链与旧历史新浪回退均有真实故障注入验收，完整记录见 [ACCEPTANCE.md](ACCEPTANCE.md)。

## 部署信息

Render 免费 Node 服务已创建，服务 ID：srv-dc8okunlk1mc73eeum2g，新加坡区域，Node 24.16.0。前后端同源托管，不依赖本机开机。腾讯报价、腾讯多入口日线、新浪 raw+qfq.js 与东方财富前复权回退提供真实数据，另保留独立演示模式；场外情报的 7 个源由云端实例直接出网采集。

最终生产应用提交为 `98df25c`，Render 部署 `dep-dchljbs0916s73dnfvhg` 已 live；[GitHub CI](https://github.com/Audiet0818/qinghe-stock-lab/actions/runs/49969541434)通过。公网量化验收 1W/1M/3M/1Y=5/22/66/252、252 个指标点独立复算和分时全部通过；旧历史 1Y/1W=252/5 与 AAPL 演示隔离通过。本次云端实际命中腾讯源，新浪回退由强制前置源失败后的真实网络证据单独验证。

免费实例闲置约 15 分钟休眠，首次访问可能需要等待启动；休眠或重部署后的临时 SQLite 自动重建。数据中心标注临时存储，应用会重新采集数据。

## 本机运行

双击[启动脚本](启动青禾行情.cmd)，或在项目目录执行 npm ci 与 npm start。交付包包含已构建前端、报告字体与 PDF，无需另外安装前端依赖即可启动。完整重建方法见运行说明。
