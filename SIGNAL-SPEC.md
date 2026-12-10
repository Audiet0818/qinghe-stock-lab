# 青禾行情 · 特殊场外信号与金融情感分析迭代契约（SIGNAL-SPEC）

## 1. 迭代目标与硬性约束
- 在现有 4 源场外情报体系（eastmoney_news / cninfo_ann / eastmoney_ann / eastmoney_report）基础上，拓展为 **7 源真实场外信号与可解释金融情感分析系统**。
- 纳入 6 大特殊场外因素（政要表态与地缘政策、央行与宏观流动性、产业链与科技巨头事件、大宗商品与外盘联动、社交舆论与资金情绪、公司治理与监管合规），对每条情报执行可解释情感打分（-100..+100）、否定/程度修饰处理、实体提取与板块/标的传导分析。
- 严禁新增第三方 npm 依赖（仅用 Node 24 原生能力与现有 express/cors/MUI）。
- 严禁 Mock 假数据冒充真实信号；单源失败仅记录 sourcesStatus 错误，其余源正常返回；全部源失败有旧缓存返回 stale，无缓存返回 502。
- 100% 保留原有阶段 1（115 项）测试及 demo/live 行情接口不破坏；同步更新并扩充阶段 2 场外测试覆盖新源与情感引擎。
- UI 严格延续浅色青白蓝小圆角 Google Material 风格（主卡 12px、输入框 10px、按钮/导航/子块 8px、标签 6px，sx 写显式 px 字符串），禁止暗黑金融风，禁止防御性免责声明文案。

## 2. 六大特殊场外因素分类体系（factorId）
1. `geopolitics`（政要与地缘）：特朗普、白宫、关税、制裁、出口管制、实体清单、贸易战、地缘冲突、外交表态等。
2. `macro_policy`（宏观与央行）：美联储、鲍威尔、CPI、非农、降息、加息、央行、降准、LPR、财政政策、国债收益率等。
3. `industry_event`（产业链事件）：黄仁勋、英伟达、马斯克、特斯拉、苹果、华为、台积电、芯片/AI算力、砍单/加单、价格战、产能与新品等。
4. `commodity_fx`（大宗与外盘）：原油、布伦特、黄金、碳酸锂、铜、汇率、离岸人民币、美元指数、纳斯达克、A50、恒生科技等。
5. `social_sentiment`（股吧与舆情）：东方财富股吧热议话题（发帖量/点击量/多空投票）、散户情绪、涨停/洗盘/分歧讨论等。
6. `governance_reg`（治理与监管）：起诉、董事会分歧、证监会、问询函、监管警示、高管变动、回购、增持、减持、业绩修正等。

## 3. 新增 3 个真实数据源（均已实测 HTTP 200，免登录）
与原有 4 源合并为 7 源：
5. **sina_flash（新浪财经 7x24 全球电报，category="flash"，支持全局与关键词/代码过滤）**：
   - GET `https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=20&zhibo_id=152&tag_id=0&dire=f&dpc=1&pagesize=20&type=0` (Referer: `https://finance.sina.com.cn/7x24/`)
   - 字段：`result.data.feed.list[]` 中的 `id`, `rich_text`（常见【标题】正文）, `create_time` (YYYY-MM-DD HH:mm:ss), `tag[].name`, `ext`（JSON，含 `stocks[]` 可提取关联市场与代码）。
6. **eastmoney_flash（东方财富 7x24 全球快讯，category="flash"，支持全局与关键词/代码过滤）**：
   - GET `https://np-weblist.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=20&req_trace=1` (Referer: `https://kuaixun.eastmoney.com/`)
   - 字段：`data.fastNewsList[]` 中的 `code`, `title`, `summary`, `showTime`, `stockList`, `pinglun_Num`；详情页 `https://finance.eastmoney.com/a/<code>.html`。
7. **eastmoney_guba（东方财富股吧热议话题，category="social"，支持全局与关键词/代码过滤）**：
   - GET `https://guba.eastmoney.com/interface/GetData.aspx?path=newtopic/api/Topic/HomePageListRead&param=ps=15&p=1` (Referer: `https://guba.eastmoney.com/`)
   - 字段：`re[]` 中的 `htid`, `nickname`（话题标题）, `desc`（话题导语）, `postNumber`（讨论帖数）, `clickNumber`（浏览量）, `voteInfo`（投票议题）, `stock_list[]`；详情页 `https://guba.eastmoney.com/topic,newtopic,<htid>.html`。
- **查询路由规则**：
  - 6 位股票代码（如 `600519`）：并发拉取原 4 源 + 从 `sina_flash`/`eastmoney_flash`/`eastmoney_guba` 拉取并按代码/简称/关联板块过滤匹配条目（不匹配不硬塞无关快讯）。
  - 关键词（如 `特朗普 黄仁勋`、`关税 芯片`、`美联储`、`白酒`）：并发拉取 `eastmoney_news` + `cninfo_ann` + 从 `sina_flash`/`eastmoney_flash`/`eastmoney_guba` 按分词过滤匹配条目。
  - 全局雷达查询（`q` 为空或 `q="global"` / `q="全球信号"`）：并发拉取 `sina_flash` + `eastmoney_flash` + `eastmoney_guba` + `eastmoney_news`（默认主题词 `特朗普 美联储 关税 芯片`），输出实时全局场外信号流。

## 4. 金融情感与传导分析引擎契约（backend/intel/sentiment.js）
- 导出 `FACTOR_CATALOG`（6 大因素的 id/name/description）、`analyzeSentiment(item, { query, symbol, stockName } = {})` 与 `summarizeSentiment(items)`。
- `analyzeSentiment(item)` 返回结构（挂载于清洗后条目的 `sentiment` 字段）：
  ```json
  {
    "score": -42,
    "label": "bearish",
    "confidence": 84,
    "intensity": "high",
    "factors": ["geopolitics", "industry_event"],
    "entities": ["特朗普", "黄仁勋", "英伟达"],
    "signals": [
      { "term": "300%关税", "polarity": "bearish", "weight": -28, "factor": "geopolitics", "negated": false }
    ],
    "transmission": [
      { "trigger": "政要关税/出口限制表态", "sectors": ["半导体", "AI算力", "国产替代"], "symbols": ["300750"], "direction": "bearish", "impact": "海外限制施压出口链，同时催化国产替代关注" }
    ]
  }
  ```
- **关键 NLP 算法要求**：
  1. **金融词典 + 领域短语**：覆盖利多（降息、降准、增持、回购、超预期、大涨、豁免、签署协议、订单增长、突破、放量上涨、上调评级、净流入、业绩预增等）与利空（关税、制裁、出口管制、起诉、屈服、施压、加息、暴雷、减持、问询函、下调、砍单、暂无计划、净流出、回落、冲突升级等），区分标题权重（1.4x）与正文权重（1.0x）。
  2. **否定词窗口反转**：在触发词前 6 个字符内出现否定词（`暂无`、`无`、`未`、`否认`、`不涉及`、`取消`、`豁免`、`解除`、`避免`、`停止`）时，翻转极性并标记 `negated: true`（例如“暂无向人形机器人方向发展的计划”应识别为中性偏空/降温信号，而非机器人利多；“取消关税/豁免制裁”应翻转为利多）。
  3. **程度副词与量化冲击加权**：出现 `300%`、`超亿元`、`大幅`、`飙升`、`重挫`、`猛涨`、`暴跌`、`突发`、`紧急`、`历史新高` 等修饰时提升权重 1.25x~1.5x。
  4. **多空分歧识别**：当正向总分与负向总分均 >= 18 且差值较小（`|pos - neg| <= 12`），或存在明确分歧词（`诱多还是洗盘`、`多空分歧`、`冲高回落`、`面临两难`）时，标记 `label: "mixed"`。
  5. **实体与传导映射**：识别关键人物/机构（特朗普、黄仁勋、马斯克、鲍威尔、英伟达、美联储、特斯拉、华为、宁德时代、贵州茅台、央行等）及 6 大因素，给出受影响板块、关联 A 股代码与传导方向说明。
- `summarizeSentiment(items)` 返回 `sentimentSummary`：
  `{ overallScore, overallLabel, counts: { bullish, bearish, neutral, mixed }, bullishRatio, bearishRatio, factorBreakdown: [{ id, name, count, avgScore }], topSignals: [{ id, title, sourceName, score, label, factors, entities, transmission }] }`。

## 5. 持久层与 API 扩展契约（backend/intel/）
- **SQLite 兼容迁移**：在 `intel_items` 表通过安全 `ALTER TABLE ... ADD COLUMN`（若列不存在）新增 `sentiment_json TEXT NOT NULL DEFAULT "{}"`, `sentiment_score REAL NOT NULL DEFAULT 0`, `sentiment_label TEXT NOT NULL DEFAULT "neutral"`, `factors_json TEXT NOT NULL DEFAULT "[]"`，并在读取/写入时完整序列化与反序列化 `sentiment` 对象。旧库无需删表即可无缝平滑升级。
- **查询接口增强**：
  - `GET /api/intel?q=...&category=all|news|announcement|report|flash|social&sentiment=all|bullish|bearish|neutral|mixed&factor=all|geopolitics|macro_policy|industry_event|commodity_fx|social_sentiment|governance_reg&sort=heat|relevance|time|sentiment_abs&limit=30&refresh=0|1`
  - 返回体保持原有字段完全兼容，并新增 `sentimentSummary` 字段；每条 `item` 新增 `sentiment` 对象。
  - `GET /api/intel/radar?limit=25&refresh=0|1`：快捷获取全局特殊场外信号雷达（默认聚合 7x24 快讯 + 股吧舆情 + 政要/宏观热点新闻 + 情感聚合面板）。
  - `GET /api/intel/status`：新增 `factors`（6 大因素目录）与 `sentimentDistribution`（库内多空分布统计）。

## 6. 前端界面扩展契约（frontend/src/）
- 保持浅色青白蓝小圆角 Material 风格，严禁暗黑金融风与防御性文案。
- **IntelPage.tsx 升级**：
  1. 顶部新增「全球信号雷达」一键入口与特殊场外主题快捷标签（除原有 `600519`/`300750`/`000001`/`白酒` 外，新增 `全球信号`、`特朗普 黄仁勋`、`关税 芯片`、`美联储 降息`、`原油 黄金`）。
  2. 新增 **场外情感与信号传导仪表盘**（展示综合情绪指数 -100..+100、多空占比条、看多/看空/分歧/中性计数、以及 6 大特殊因素分布可点击筛选芯片）。
  3. 分类筛选新增 `7×24快讯`（`flash`）、`股吧舆情`（`social`）；新增情感极性筛选（全部/偏多/偏空/分歧/中性）与「信号强度排序」（`sentiment_abs`）。
  4. 每条情报卡片展示：情感极性徽章（如 `偏多 +38` / `偏空 -45` / `分歧` / `中性`）、特殊因素标签、识别实体标签、**触发词与传导链条条带**（如 `触发：300%关税(-28)、施压(-14) → 传导：半导体 / AI算力 / 国产替代`），仍保留「原始 vs 清洗后」并排对照展开功能。
- **StockIntelPanel.tsx 升级**：在行情概览页的个股情报面板中展示该股的「场外情绪综合分」与每条情报的情感徽章/因素标签。
- **DataPage.tsx 升级**：展示 7 个真实源、库内多空情绪分布与分类统计（含快讯与股吧舆情）。
