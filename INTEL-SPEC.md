# 青禾行情 · 真实 A 股场外信息接入契约（INTEL-SPEC）

## 1. 目标与硬性约束
- 在 stock-material（React 19 + TypeScript + MUI + Express 5 ESM + node:sqlite）上接入真实 A 股“场外信息”多源采集、文本清洗、跨源去重、SQLite 结构化存储、相关性/热度排序、定时抓取与前端展示（含自选股原始/清洗后数据对比）。
- 严禁新增第三方 npm 依赖（仅使用 Node 24 原生 fetch / node:sqlite / node:crypto 与现有 express / cors / MUI）。
- 严禁使用 Mock/假数据冒充真实场外信息；单源失败时在 sourcesStatus 记录错误并保留其余成功源结果；全部源失败时有旧缓存返回 stale，无缓存返回 502 INTEL_UPSTREAM_UNAVAILABLE。
- 100% 保留现有 115 项测试及 demo/live 行情接口语义不破坏。
- UI 严格延续浅色青白蓝 Google Material 风格（主卡 12px、输入框 10px、按钮/导航/子块 8px、标签 6px，sx 写显式 px 字符串），禁止暗黑金融风，禁止防御性免责声明文案。

## 2. 真实数据源清单（免登录、免 Cookie，均已实测 HTTP 200）
1. **eastmoney_news（财经新闻，category="news"，支持代码与任意关键词，Render 新加坡实测 200）**：
   - GET https://search-api-web.eastmoney.com/search/jsonp?cb=cb&param=<JSON>
   - param: { uid:"", keyword: query, type:["cmsArticleWebOld"], client:"web", clientType:"web", clientVersion:"curr", param:{ cmsArticleWebOld:{ searchScope:"default", sort:"default", pageIndex:1, pageSize:12, preTag:"<em>", postTag:"</em>" } } }
   - 字段：code, title(含<em>), content(含<em>与全角空格), date("YYYY-MM-DD HH:mm:ss"), mediaName, url。
2. **cninfo_ann（巨潮资讯官方公告，category="announcement"，支持代码与任意关键词，Render 新加坡实测 200）**：
   - POST https://www.cninfo.com.cn/new/hisAnnouncement/query (application/x-www-form-urlencoded)
   - 代码查询必须带 orgId（stock=<code>,<orgId>）：内置 8 支核心 A 股快速映射 {600519:"gssh0600519",000001:"gssz0000001",300750:"GD165627",600036:"gssh0600036",601318:"gssh0601318",000858:"gssz0000858",002594:"gssz0002594",600900:"gssh0600900"}，其余 6 位代码按需从 https://www.cninfo.com.cn/new/data/szse_stock.json 懒加载并内存缓存 24h。
   - 关键词查询：column=szse&tabName=fulltext&searchkey=<kw>&isHLtitle=true&pageNum=1&pageSize=12。
   - 字段：announcementId, secCode, secName(含<em>), announcementTitle(含<em>), announcementTime(epoch ms), adjunctUrl(拼接 https://static.cninfo.com.cn/<adjunctUrl>)。
3. **eastmoney_ann（东方财富公告，category="announcement"，仅 6 位代码）**：
   - GET https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=10&page_index=1&ann_type=A&client_source=web&stock_list=<code>&f_node=0&s_node=0
   - 字段：art_code, title(常见“贵州茅台:贵州茅台...”冗余前缀), display_time("YYYY-MM-DD HH:mm:ss:SSS" 冒号毫秒), notice_date, codes[0].short_name, columns[].column_name；详情页 https://data.eastmoney.com/notices/detail/<code>/<art_code>.html。
4. **eastmoney_report（东方财富研报摘要，category="report"，仅 6 位代码）**：
   - GET https://reportapi.eastmoney.com/report/list?industryCode=*&pageSize=10&industry=*&rating=&ratingChange=&beginTime=<1年前>&endTime=<今天>&pageNo=1&fields=&qType=0&orgCode=&code=<code>&rcode=
   - 字段：infoCode, title, stockCode, stockName, orgSName, researcher/author(字符串或数组), publishDate("YYYY-MM-DD HH:mm:ss.SSS"), emRatingName, indvInduName, predictThisYearEps(去尾零), predictThisYearPe(去尾零)；PDF https://pdf.dfcfw.com/pdf/H3_<infoCode>_1.pdf。
- 注意：东财公告/研报在海外云节点可能触发 HTTP 567 WAF，provider 须支持单源独立超时（默认 12000ms）、非 403/567 才重试 1 次，并可选源级 5 分钟熔断；单源失败绝不影响 cninfo_ann 与 eastmoney_news 返回。

## 3. 文本清洗、去重与排序契约（backend/intel/cleaner.js）
- cleanText(raw, { stockName, stripCompanyPrefix }) 返回 { cleaned: string, rulesApplied: string[] }：
  1) strip_html: 剥离 <em> 等全部 HTML 标签
  2) decode_entities: 解码 &nbsp; &amp; &lt; &gt; &quot; &#39; 与数字实体
  3) nfkc_whitespace: NFKC 归一（全角转半角）、移除零宽字符、折叠 　 及连续空白
  4) remove_boilerplate: 清理 “原标题：” / “责任编辑：...” / “更多>>” / “（完）”
  5) trim_company_prefix: 标题中重复公司名前缀（如 “贵州茅台:贵州茅台第五届...” -> “贵州茅台第五届...”）
- normalizeTimestamp(raw) 统一输出 ISO 8601 (+08:00)，支持冒号毫秒、点毫秒、秒级/毫秒级时间戳，记录 normalize_time 规则。
- deduplicateItems(items): 规范化去重键 SHA-256(symbolOrMarket | YYYY-MM-DD | normTitle).slice(0,24)，跨源合并重复条目（如巨潮公告与东财公告同一份公告），保留信息更完整者并合并 mergedSources 数组，返回 { items, rawCount, cleanedCount, dedupedCount }。
- scoreItems(items, { query, symbol, stockName, nowMs }): 计算 relevanceScore (0..100) 与 heatScore (0..100，时间衰减半衰期 48h + 来源权重 announcement 1.0 / report 0.92 / news 0.85 + 跨源印证加分 +12)。

## 4. Provider 模块导出契约（backend/providers/intel.js）
- 导出 INTEL_SOURCES（4 个源的元信息数组：{ id, name, category, supportsKeyword, supportsSymbol, endpoint }）
- 导出 createIntelProvider({ fetch, timeoutMs = 12000, retries = 1, now = () => Date.now(), cooldownMs = 300000 } = {})：
  - info(): 返回 INTEL_SOURCES
  - fetchIntel({ query, symbol, stockName, limit = 12, signal } = {}): 并行拉取适用源（纯 6 位代码拉 4 源，关键词拉 eastmoney_news + cninfo_ann；若已知 stockName 则同时增强匹配），返回 { rawItems: RawIntelItem[], sourcesStatus: SourceStatus[], fetchedAt: string }。
- RawIntelItem 结构：{ externalId, source, sourceName, category, symbol, stockName, rawTitle, rawSummary, rawPublishedAt, url, mediaName, author, rating, extra }。
- SourceStatus 结构：{ id, name, category, ok, count, durationMs, statusCode, error }。

## 5. SQLite 结构化存储与后端 API 契约（backend/intel/*）
- 复用 live/config.js 的 dbPath（默认 stock-material/data/qinghe.sqlite，测试支持 :memory:），新增 3 张独立表：intel_items, intel_queries, intel_jobs。
- 缓存 TTL 默认 600s（QINGHE_INTEL_TTL_SECONDS），定时任务默认 900s（QINGHE_INTEL_INTERVAL_SECONDS），仅在 server.js 启动且 QINGHE_LIVE!=="0" 时运行（createApp 不启定时器）。
- REST API：
  1) GET /api/intel?q=<代码或关键词>&category=all|news|announcement|report&sort=heat|relevance|time&refresh=0|1&limit=30
     响应：{ query, queryType: "symbol"|"keyword"|"all", symbol, stockName, category, sort, items: IntelItem[], total, stats: { rawCount, cleanedCount, dedupedCount, storedCount, byCategory: { news, announcement, report } }, sourcesStatus, metadata: { cache: "hit"|"miss"|"stale", fetchedAt, ttlSeconds } }
  2) GET /api/intel/status
     响应：{ sources, storage: { engine:"SQLite", persistent, totalItems, totalQueries, totalJobs, byCategory }, cache: { ttlSeconds, hits, misses, hitRate }, scheduler: { enabled, intervalSeconds, nextRunAt, isRunning }, lastSuccessAt, observedAt }
  3) GET /api/intel/jobs?limit=20
     响应：{ items: IntelJob[], total }
  4) POST /api/intel/collect  body: { query?: string, symbols?: string[] } -> 202 { job, merged, queued }
- IntelItem 返回字段：id, symbol, stockName, category, source, sourceName, mergedSources, title, rawTitle, summary, rawSummary, publishedAt, rawPublishedAt, url, mediaName, author, rating, cleaningRules, relevanceScore, heatScore, fetchedAt。

## 6. 前端页面与交互契约（frontend/src/**）
- 路由与导航：useHashRoute 新增 "intel"（#/intel 与 #/intel/:query），AppShell 导航栏新增“场外情报”（位于“自选清单”与“数据中心”之间）。
- IntelPage.tsx：
  - 顶部搜索框支持输入股票代码或关键词 + 快捷切换芯片（自选股 + 600519/300750/000001 + 白酒/新能源/人工智能）+ “查询”与“立即抓取”按钮。
  - 管线统计条：原始抓取 / 清洗后 / 去重合并 / SQLite 已入库，以及各真实数据源状态标签（成功条数与耗时）。
  - 分类筛选（全部/财经新闻/公司公告/研报摘要）、排序切换（热度/相关性/最新时间）、以及“原始 / 清洗对比”开关。
  - 列表卡片展示清洗后标题（外链原文/PDF）、摘要、来源、多源去重标记、发布时间、相关度与热度分数；开启对比或点击单条“查看清洗对比”时，并排展示 rawTitle/rawSummary/rawPublishedAt 与 cleaned 结果及命中的 cleaningRules 标签。
- StockIntelPanel.tsx（嵌入 MarketPage.tsx 个股详情下方，仅 live 模式显示）：展示当前选中股票的最新 5 条场外情报，支持一键跳转到 #/intel/<symbol> 查看全部与清洗对比。
- DataPage.tsx：增加“场外情报采集概览”卡片，展示 intel SQLite 入库总量、分类统计、定时抓取状态及最近场外采集任务。
- 严禁执行 npm install / npm run build / 操作浏览器（由主控统一构建验收）。
