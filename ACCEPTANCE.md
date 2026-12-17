# 青禾行情 · 真实数据升级验收

日期：2026-12-03（Asia/Shanghai）。前一版固定样本与小圆角交付保留于阶段1备份；本文记录真实数据升级版。

## 功能与链路

| 项目 | 实现及实际观测 |
|---|---|
| 默认数据 | 腾讯财经公开报价与日线，8支A股；保留独立的12支演示样本 |
| 采集清洗 | GB18030解码；数值转换；成交量手→股、市值亿元→元；非法日期过滤、按交易日去重排序 |
| 持久化 | SQLite 3.53，WAL模式；8条最新报价、2,560条历史点；重复采集保持2,560点 |
| 缓存 | 报价60秒、日线6小时；冷请求真实采集，后续命中本地库；保留行情时间和采集时间两个字段 |
| 任务 | 启动预热、每300秒周期采集、异步手动采集；记录状态、耗时与成功失败数量 |
| 前端 | React19 + TypeScript + MUI；真实/演示切换，按模式分别保存自选；新增数据中心 |
| 风格 | 浅色Material，小圆角主卡片12px、按钮8px；保持既有配色 |
| 在线演示 | https://qinghe-stock-lab.onrender.com/ ，数据中心 https://qinghe-stock-lab.onrender.com/#/data；独立 Render 免费实例 |

## 自动测试与构建

- 最终自动回归：**115项通过，0失败**；覆盖原演示行为、真实采集解析、SQLite、TTL、过期缓存、错误处理、并发合并和异步任务。
- 生产构建：TypeScript校验与Vite打包通过，966个模块；免费云部署追加4项存储配置回归。
- GitHub 云端 CI：[测试与构建](https://github.com/Audiet0818/qinghe-stock-lab/actions/runs/47137445712)通过。
- 新增真实数据测试使用固定上游响应及隔离数据库，不依赖行情服务器在线；真实网络验收另行保存。
- 日线区间取真实交易日末尾5/22/66/252点，不生成工作日补齐真实历史。
- 日线收盘与报价可能处于不同快照时刻，分别保留来源信息，不强制改写末点。

## 真实网络与数据证据

1. 实采8支A股均返回有效报价；600519观测价1,485.00元，来源时间2026-12-03 16:14或16:15；000001观测价12.10元。收盘后行情时间不随请求时钟变化。
2. 实采全部股票各320条清洗日线，共2,560点；1Y接口提供末尾252点，1W与其末尾5点完全一致。
3. 使用全新内存SQLite、无预热的独立HTTP服务：单次冷查询308.50ms（miss），随后查询2.06ms（hit）。这是一次观测，不作为普遍性能保证。
4. 公网手动采集任务c218e73f-0c0f-4a1a-8e58-2ee5a85be756成功，8支成功、0支失败，耗时749ms；重复写入无历史点重复。
5. 实际常驻服务已观测两次周期任务成功：2026-12-03T13:02:46.846Z与13:07:47.013Z（北京时间21:02和21:07）；各更新8条报价，复用尚在6小时期限内的历史。
6. 重启持久化验证：通过；停止并重新启动实际8787服务后，8条报价、2,560条历史点及原有11个任务全部保留，252点历史逐点一致。

证据：[真实HTTP集成](evidence/live-smoke.json)、[采集器实测](evidence/provider-probe.live.json)、[独立冷/热查询](evidence/live-cold-cache.json)、[重启前](evidence/live-persistence-before.json)、[重启后](evidence/live-persistence-after.json)。

## 浏览器走查

- 桌面：真实模式搜索000001→平安银行；1Y252点→1W5点；添加自选、刷新保留；切到演示后可查询AAPL，再切回真实无数据串用。
- 数据中心：显示SQLite行数、TTL、命中率、调度状态和任务列表；实际点击采集，HTTP202返回任务，完成后更新状态。
- 手机400×900：搜索300750→宁德时代、3M66点、四页底部导航；数据中心表格在自身容器内横向滚动。
- 桌面与手机documentElement的scrollWidth等于clientWidth，无页面横向溢出。重启后独立页面走查的浏览器控制台0错误、0警告；服务停止期间，原页面健康轮询曾记录3次502，重启后恢复。

截图：[真实行情桌面](evidence/live-market-desktop.png)、[真实行情手机](evidence/live-market-mobile.png)、[数据中心桌面](evidence/live-data-desktop.png)、[数据中心手机](evidence/live-data-mobile.png)。

## 集成审查

- 总市值只取上游总市值字段45；缺失为null，未借用流通市值字段44。
- 严格校验日历日期和时分秒；缺失行情时间不以抓取时间替代。
- 冷缓存判断参数、详情接口形状、POST数组请求体校验均增加回归测试。
- 进程重启将遗留queued/running任务记录为中断，并保留历史任务。
- 独立审计发现的刷新覆盖范围及缺失报价负缓存问题：已修复并回归通过；全量刷新在子集任务之后排队补采，缺失单支报价使用15秒负缓存，队列、重启与关闭行为均有测试。

## 报告、部署与协作

- [一页PDF](report/main.pdf)沿用用户提供的北邮模板；含引言、方法、实验、结论与架构图。已填入张洋瀛、2023212365、指导教师李润楠；编译并渲染检查为一页。
- Render 免费云端完整验收通过：真实8支报价、2560条日线、252/5点切换与缓存命中、全量手动采集成功；[云端实测](evidence/cloud-acceptance.json)。独立运行，不依赖本机开机。
- [Render配置](render.yaml)适合常驻调度；长期跨部署保存SQLite需挂持久卷并设置QINGHE_DB_PATH。[Vercel配置](vercel.json)提供按请求函数运行，其临时数据库不跨实例持久化，不提供常驻周期任务。
- live-provider、live-backend、live-frontend使用opencode-go / deepseek-v4.1-flash / max；另复用live-provider做只读审计。lead负责设计、契约、源码审查和最终实测。
- 已按提交者要求发布[代码仓库](https://github.com/Audiet0818/qinghe-stock-lab)，首个commit为a813cd5；Render免费服务已创建，腾讯同源代理日线已通过本地115项回归与云端端点探测，详见[提交清单](SUBMISSION.md)。

## 阶段 2 · 真实 A 股场外信息源迭代验收（2026-12-10）

| 项目 | 实现及实际观测 |
|---|---|
| 多源聚合 | 东方财富财经新闻（代码/关键词）、巨潮资讯官方公告（代码/关键词 + szse_stock 映射）、东方财富公告（代码）、东方财富研报摘要（代码） |
| 文本清洗 | 剥离 HTML 标签（如 `<em>`）、解码 HTML 实体、NFKC 全角与空白归一、清理重复公司名前缀与样板词、时间统一为 ISO 8601 (+08:00)，逐条保留原始文本与清洗规则标签 |
| 跨源去重 | 基于 `(symbol|MARKET) + 日期 + 规范化标题` SHA-256 指纹合并重复公告（如巨潮与东财同一公告合并并标注 `mergedSources`）；600519 实测原始 48 条 → 去重 11 条 → 入库 37 条 |
| 结构化存储 | 复用 SQLite（WAL 模式），新增 `intel_items` / `intel_queries` / `intel_jobs` 三表；支持 TTL 600s 缓存、每 900s 定时采集与异步手动采集（202） |
| 排序与前端 | 支持热度排序、相关性排序、最新发布；新增独立「场外情报」页（含全局/单条原始与清洗后并排对照）、行情页个股关联情报面板与数据中心情报概览 |
| 回归与构建 | 后端 161 项测试全过（16 suites，0 fail）；前端 TypeScript 校验与 Vite 构建通过（972 modules）；浏览器桌面 1440px 与移动 400px 零横向溢出、Console 0 错误 0 警告 |

- 实网验收记录：[intel-acceptance.json](evidence/intel-acceptance.json)
- 界面截图证据：[600519 原始/清洗对比](evidence/intel-600519-compare.png)、[关键词白酒检索](evidence/intel-keyword-baijiu.png)、[行情页关联情报](evidence/market-600519-intel.png)、[数据中心情报概览](evidence/data-center-intel.png)、[移动端场外情报](evidence/intel-mobile.png)

## 阶段 2 进阶 · 特殊场外信号与金融情感分析迭代验收（2026-12-10）

| 项目 | 实现及实际观测 |
|---|---|
| 7 源实时聚合 | 原 4 源 + 新增新浪财经 7×24 全球电报、东方财富 7×24 快讯、东方财富股吧热议（含发帖/点击/多空投票）；支持个股、关键词与全局信号雷达（`GET /api/intel/radar`） |
| 6 大特殊场外因素 | 政要与地缘（`geopolitics`）、宏观与央行（`macro_policy`）、产业链事件（`industry_event`）、大宗与外盘（`commodity_fx`）、股吧与舆情（`social_sentiment`）、治理与监管（`governance_reg`） |
| 可解释情感引擎 | 金融词典（标题 1.4x / 正文 1.0x）、6 字符分句内否定词反转（不跨标点误伤后续利多词）、程度副词加权、多空分歧（`mixed`）识别、实体提取与板块/标的传导链生成 |
| SQLite 平滑迁移 | 通过 `PRAGMA table_info` 自动 `ALTER TABLE` 增量补齐 `sentiment_json`/`sentiment_score`/`sentiment_label`/`factors_json`，兼容既有库无损升级 |
| 代码审查与修复 | 修复否定词跨分句误伤、`DataPage` 7 源元数据态误报“源站异常”以及 `StockIntelPanel` 热门因素未按命中数排序等 3 处问题，补充回归用例 |
| 回归与实网验收 | 后端 188 项测试全过（16 suites，0 fail）；前端构建通过（973 modules）；本地与 Render 云端实网 `signal-acceptance.mjs` 全部通过；桌面 1440px / 移动 400px 零溢出、Console 0 错误 0 警告 |

- 实网验收记录：[signal-acceptance.json](evidence/signal-acceptance.json)
- 界面截图证据：[全球信号雷达](evidence/signal-radar-desktop.png)、[特朗普/黄仁勋情感传导](evidence/signal-trump-huang.png)、[600519 个股情绪面板](evidence/market-600519-sentiment.png)、[数据中心 7 源与多空分布](evidence/data-center-7sources.png)、[移动端信号雷达](evidence/signal-radar-mobile.png)

## 阶段 3 · 真实 A 股量化交互看板验收（2026-12-17）

| 项目 | 实现及实际观测 |
|---|---|
| 真实行情 | 8 支 A 股完整 320 根前复权 OHLCV 与最新交易日分时；日线按腾讯 proxy → 腾讯 web → 腾讯 ifzq → 新浪 raw+qfq.js → 东方财富 fqt=1 顺序回退，单源完整返回；成交量单位手、成交额单位元；上证指数独立对比 |
| 指标与信号 | MA5/20/60、量 MA5/20、MACD(12,26,9)、Wilder RSI14、BOLL(20,2σ)；先以完整历史预热再截取显示窗口；识别异常量、涨停与跌停 |
| 交互看板 | Lightweight Charts 5.4.0；日K + 独立成交量 + MACD/RSI 副窗格，分时价格/累计均价/量柱，个股/指数归一化对比；十字光标、缩放、指标开关与文本数据表 |
| 缓存与降级 | 日线/指数/资金 30 秒、分时 15 秒内存 TTL，5 秒失败负缓存与单飞合并；指数和资金分别降级，不阻断主K线 |
| 旧功能回归 | 原报价、历史、真实/演示隔离、自选、7 源情报、情感分析和数据中心接口保持独立；demo 不请求量化接口 |
| 自动回归 | 根智能体独立执行最终 `npm test`：322 tests / 26 suites / 322 pass / 0 fail；记录见 [quant-full-tests.txt](evidence/quant-full-tests.txt) |
| 浏览器验收 | 23 张真实/边界截图；根智能体在最终重启服务上复核 1Y=252、RSI+BOLL、真实分时 09:30/均价、上证对比与相对收益，桌面无横向溢出，Console 0 错误 0 警告 |

- 真实采集器复测：[quant-provider-smoke.json](evidence/quant-provider-smoke.json)，600519 日K 320 根、上证指数 320 根；分时累计量额和累计均价复算一致。
- 真实 Service 复测：[quant-service-smoke.json](evidence/quant-service-smoke.json)，1Y 返回 252 根、252 个指数对比点；完整指标与 14 条区间信号。
- 独立 HTTP 数值验收：[quant-acceptance.json](evidence/quant-acceptance.json)，1W/1M/3M/1Y 分别 5/22/66/252 根；独立实现逐项复算 MA、量 MA、MACD、RSI、BOLL，并核对历史 OHLCV、跨周期一致性、分时累计/增量和非法参数 400。
- 上游原始证据：[quant-source-sample.json](evidence/quant-source-sample.json)，保留腾讯日K、分时、指数与东方财富资金字段样本。资金流上游测试中出现过连接关闭，响应按契约独立显示空态；此前同一服务实测 120 条资金点成功。
- 独立审查修复：处理多源同时失败后的负缓存拒绝，避免未处理 Promise；服务端主动 AbortError 在客户端仍连接时返回 499；股票空 qfqday 不再冒充前复权；缺失来源时间不伪造 15:00；可见窗口无资金点时显示空态。对应回归均已通过。
- 浏览器证据：[逐项走查与截图索引](evidence/quant-ui/README.md)、[结构化断言](evidence/quant-ui/browser-acceptance.json)、[根智能体最终复核](evidence/quant-root-browser.json)。移动 390px 无页面横向溢出；demo 不请求 `/api/quant`。
- 独立审查复核：阻断/P1/P2 遗留均为 0；负缓存、AbortError、qfqday、资金空窗口和 asOf 修复均已定向复测。
- 云端可用性修复：Render 上腾讯 proxy/web/ifzq 日线均出现 HTTP 501、东财网络不可达后，量化日线/指数与旧历史接口加入新浪真实日K：股票使用 qfq.js 因子执行 `OHLC=raw/factor`、volume 股/100转为手，指数 sh000001 直接保留OHLC并转换成交量；provider=sina、asOf=null。链末仍保留东方财富真实前复权源。每次完整历史仅使用一个来源，不跨源拼接；新浪乘法复权与腾讯加法复权在早期交易日存在口径差异，最近factor=1区间一致。
- 新浪强制回退实网证据：[量化股票与指数](evidence/quant-sina-acceptance.json)、[旧历史接口](evidence/live-sina-acceptance.json)。前置源由测试注入 HTTP 503，随后真实请求新浪；两条链路均返回320根，量化股票/指数和旧 `{date,close}` 契约分别复核通过。
- 最终云端发布：应用提交 `98df25c`，Render `dep-dchljbs0916s73dnfvhg` 已 live；[CI 49969541434](https://github.com/Audiet0818/qinghe-stock-lab/actions/runs/49969541434)通过。公网 [quant-acceptance.json](evidence/quant-acceptance.json) 为 passed=true，四区间5/22/66/252、252个指标点、分时与非法参数均通过；[final-cloud-smoke.json](evidence/final-cloud-smoke.json) 验证旧历史252/5与AAPL演示5点。本次云端实际命中腾讯，新浪回退由上述真实故障注入证据独立验证。
- 公网浏览器最终复核：桌面1M=22并切换1Y=252；390px视口clientWidth=scrollWidth=380，无横向溢出；Console 0错误0警告。证据 [quant-public-browser.json](evidence/quant-public-browser.json)、[桌面截图](evidence/quant-public-final-desktop.png)、[手机截图](evidence/quant-public-final-mobile.png)。
- 协作分工：quant-data、quant-core、quant-frontend 使用 opencode-go / deepseek-v4.1-flash / max；live-provider 独立审查并实现旧历史新浪回退；lead 负责契约、集成、数值复核、浏览器与云端最终验收。
