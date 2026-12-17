# 量化看板浏览器验收证据（task-19）

- **验收日期**：2026-12-17（Asia/Shanghai）
- **被测页面**：http://127.0.0.1:8787/#/market/600519 （真实行情 live；demo 隔离项单独记录）
- **最终构建**：`npm --prefix frontend run build`（`tsc --noEmit && vite build`）通过，vite 7.3.8、986 modules；入口 `index-Bn4cYP93.js`（182,976 bytes）、样式 `index-Dt3ruM8a.css`（1,613 bytes）。最终 `page.reload` 后 scripts 仅加载该 bundle。
- **浏览器**：Playwright Chromium（router_browser 专用 tab），桌面视口 950×1074、移动视口 390×844。
- **结论**：**通过，无阻塞**。23 张截图在本目录；结构化摘要见 [browser-acceptance.json](./browser-acceptance.json)。
- **回归基线**：根集成执行 `npm test`：275 tests / 23 suites / 275 pass / 0 fail，记录见 [quant-full-tests.txt](../quant-full-tests.txt)；后端量化数值验收见 [quant-acceptance.json](../quant-acceptance.json)。

## 1. 日K、均线、副指标与范围

| 检查项 | 实测结果 | 证据 |
|---|---|---|
| 默认 1M 日K | 600519 共 22 个交易日，2026-11-18 至 2026-12-17；收 1,442.66 → 1,518.14（+5.23%），高 1,558.73、低 1,420.00；MA5 1527.79、MA20 1497.48、MA60 1397.26、RSI14 59.80、DIF 28.556、DEA 31.164、MACD 柱 −5.216、BOLL 上/中/下轨 1555.44 / 1497.48 / 1439.53 | [daily-600519-1m-final.png](./daily-600519-1m-final.png) |
| 十字光标 tooltip | 悬停 2026-12-04：开 1489.88 / 高 1518.51 / 低 1472.80 / 收 1513.00 / +1.89% / 量 5.75 万手；MA5 1485.27、MA20 1458.68、MA60 1362.14；DIF 29.663、DEA 30.221、柱 −1.116。移开后隐藏 | [daily-600519-tooltip.png](./daily-600519-tooltip.png) |
| BOLL 开关 | 鼠标点击后 aria-pressed=true、aria-label 增加“BOLL布林带”，图例出现上轨 1555.89 / 中轨 1497.66 / 下轨 1439.43；关闭后恢复 | [daily-600519-boll.png](./daily-600519-boll.png) |
| MA 开关 | MA5 从图例与 aria-label 中移除，再点击恢复；MA5 / MA20 / MA60 可独立切换 | 同上及 [daily-600519-rsi-final.png](./daily-600519-rsi-final.png) |
| 副指标 Tabs | MACD（DIF/DEA/柱）、RSI14（30/70 参考线，价格轴显示 70.0 / 30.0，图高 486、canvases 15）、无（图高 360、canvases 11、label 结尾“副指标无”） | [daily-600519-rsi-final.png](./daily-600519-rsi-final.png)、[daily-600519-no-subindicator.png](./daily-600519-no-subindicator.png) |
| 键盘可达 | 聚焦 BOLL 按钮后 Space 开启、Enter 关闭，aria-pressed 与 aria-label 同步 | 与 BOLL/MA 行同组交互注意项 |
| 滚轮缩放 | 真滚轮 wheel(0,-500) 后时间轴从 11-18/11-24/12-07/12-11/12-17 变为 11-18/11-23/11-26/12-02/12-04/12-09/12-14 | [daily-600519-wheel-zoom.png](./daily-600519-wheel-zoom.png) |
| 拖动平移 | 真鼠标 down→move(680,380,steps 12)→up 后时间轴平移，移开鼠标 tooltip 清空；页面宽度仍 940=940 | [daily-600519-drag-pan.png](./daily-600519-drag-pan.png) |

**范围切换（与 StockHero 共用 range）**：依次点击 1W → 3M → 1Y → 1M。请求序列为 `/api/quant/600519?range=1M`、`?range=1W`、`?range=3M`、`?range=1Y`、`?range=1M`，说明 1W 直接请求后端、没有映射成 1M。

- 1W：5 个交易日（2026-12-11 至 2026-12-17），区间涨跌 −1.26%；信号空态“本区间未识别到放量、涨停或跌停信号。”
- 1M：22 个交易日（2026-11-18 至 2026-12-17）。
- 3M：66 个交易日（2026-09-09 至 2026-12-17）；2 条放量信号：2026-11-02 量比 1.86×、2026-10-15 2.03×。
- 1Y：252 个交易日（2025-12-04 至 2026-12-17）；共 14 条，显示最近 6 条并由副标题标明“最近 6 / 共 14 条”（11-02 1.86×、10-15 2.03×、09-04 2.06×、08-17 2.10×、08-10 1.88×、07-20 2.01×）。
- 每个 range 最新 MA/RSI 均为有限值，无“样本不足”误报；1W 的 5 根 K 线格式、1M/3M/1Y 均正常。
- 真实上游当时资金流为 `status: unavailable`：显示“资金流向数据暂不可用”柔和空态，K 线/指标不被遮挡；`status: ok` 的表格与 `null` 单元格在 mock 中验证（见第 4 节）。

## 2. 分时、对比与股票切换

### 分时（600519）

- 只有点击“分时”后才请求 `/api/quant/600519/intraday`。最终截图 35 个点（09:30 至 10:04）：最新价 1,516.35、当日均价 1,517.77、前收 1,514.02、较前收 +0.15%、日内高 1,524.00 / 低 1,508.00、最新一分钟量 34 手、成交额 518.48 万元。
- x 轴按业务时间起于 09:30，后续 09:35/09:40/09:45/09:50/09:55；含蓝色价格线、橙色均价线、灰色虚线前收参考线、红/绿量柱及独立成交量窗格；分时视图隐藏 range 控件。
- 悬停 09:45：价格 1,518.10、均价 1,515.47、较前收 +0.27%、量 137 手、额 2,078.45 万元。
- 明细表列：时间 / 价格 / 均价 / 成交量(手) / 成交额(元) / 较昨收；脚注写明交易日 2026-12-17 及单位。
- 截图：[intraday-600519-final.png](./intraday-600519-final.png)、[intraday-600519-tooltip.png](./intraday-600519-tooltip.png)。

### 对比（个股 / 上证指数 / 相对收益）

- 图 role=img 的 aria-label 标明“贵州茅台与上证指数归一化收益对比图，近一月，含个股、上证指数与相对收益三条线，起点为 0%…”；三条线由 `benchmark.points` 直接绘制。
- 最终 1M：22 个共同交易日，个股累计 +5.23%、上证 +1.01%、相对收益 +4.22%（个股减指数）；顶部三项数字、图例、最近 10 共同交易日明细表俱全。
- 悬停 2026-12-04 的 tooltip：个股 +4.88%、上证 +0.86%、相对 +4.02%。
- 截图：[compare-600519-final.png](./compare-600519-final.png)、[compare-600519-tooltip.png](./compare-600519-tooltip.png)。

### 股票切换（600519 → 300750 宁德时代）

- 搜索建议是 `div[role=button]`；从搜索点选后 hash 变为 `#/market/300750`，当前“对比”视图保持；只发出 `/api/quant/300750?range=1M`。22 日：个股 −14.35%、上证 +1.11%、相对 −15.46%。
- 切到“日K”：宁德时代日K线图，22 个交易日 2026-11-18 至 2026-12-17，收 241.01 → 206.42（−14.35%），高 242.66 / 低 197.66，MA5 206.41 / MA20 211.01 / MA60 245.21，RSI14 37.30，DIF −9.925 / DEA −11.563 / 柱 3.275，BOLL 228.42 / 211.01 / 193.60。
- 截图：[stock-switch-300750-compare.png](./stock-switch-300750-compare.png)、[stock-switch-300750-daily.png](./stock-switch-300750-daily.png)。

## 3. 390px 响应式与演示模式隔离

- 390×844：`innerWidth` 390；document clientWidth 380 = scrollWidth 380，body scrollWidth 380；看板 x=16、宽 348。**无页面横向溢出**。
- 超出文档的节点全部是宽 760 的明细表及其内部行；其容器 `overflowX: auto`、scrollWidth 760、clientWidth 317，仅在内部滚动。
- 日K图 host 318×486；最新指标卡片 xs 两列（前四张 155px 宽），第五张“主力净流入”318px 通栏；区间信号 1 条：2026-11-25 放量，量比 1.85×。
- 对比移动端统计组宽 318 无溢出，图/表适配；移动分时（300750）31 点 09:30 至 10:00，最新 206.49、均价 207.45、前收 206.16、+0.16%。
- 截图：[mobile-390-daily.png](./mobile-390-daily.png)、[mobile-390-cards-signals.png](./mobile-390-cards-signals.png)、[mobile-390-compare.png](./mobile-390-compare.png)、[mobile-390-intraday.png](./mobile-390-intraday.png)。

**演示模式隔离**：点击“演示样本”后 `#quant-board` 消失、无“量化看板”文字，旧价格图恢复（label 收盘价走势；11月3日 至 12月2日、22 个交易日、−8.44%）。Resource timing 仅有 `/api/stocks?mode=demo`、`/api/stocks/300750?range=1M&mode=demo`、`/api/stocks?query=300750&mode=demo`、`/api/health?mode=demo`，**0 个 `/api/quant` 请求**。切回“真实行情”后 QuantBoard 与控件恢复。截图：[mobile-390-demo.png](./mobile-390-demo.png)。

## 4. 边界 mock（同一真实响应经 page.route 改写）

| 场景 | 断言与观测 | 截图 |
|---|---|---|
| asOf=null + fundFlow ok 含 null + 7 条信号 | 副标题“数据截至 —”；主力净流入卡片为 —；资金表 6 行（含表头），null→—、0→0；最新行 [2026-12-17, —, 0, —, −345.68万, −234.57万]；7 条信号显示“最近 6 / 共 7 条”，涨停 +10.01%、跌停 −9.98%、放量 3.20× 等正常；页面宽 940=940，pageerror 0 | [mock-fundflow-signals.png](./mock-fundflow-signals.png) |
| 指标不足 + benchmark.points=[] + asOf=null | 最后一日 MA5/MA20/MA60/RSI14/MACD 相关值为 null；4 张卡显示“该周期尚无足够样本”，summary 用 — 占位不崩溃；对比页无 role=img，显示同文案（不足文案合计 5 处）；pageerror 0 | [mock-insufficient-daily.png](./mock-insufficient-daily.png)、[mock-insufficient-compare.png](./mock-insufficient-compare.png) |
| 1W 返回 502（延迟 700ms）再重试 | 加载中 `aria-busy=true`、role=status“量化数据加载中”、无图表；失败 role=alert“上游行情暂时不可用，请稍后重试。 / 重新读取”，busy=false 且仍在日K；unroute 后点击“重新读取”成功恢复 1W（5 日；MA5 206.39、MA20 211.00、MA60 245.21、RSI14 37.16、DIF −9.935、DEA −11.565、柱 3.260），alert 消失；pageerror 0 | [mock-error-1w.png](./mock-error-1w.png) |
| 分时截成只有 09:30 一个点 | 不崩溃；summary“共 1 个数据点（09:30 至 09:30）”；提示“当前仅有 09:30 一个分时点，价格点与昨收参考线已按真实交易时间绘制。”；1 行 09:30 明细；最新 207.00、均价 207.00、前收 206.16、+0.41%、量 5,024 手、额 1.04 亿元；页面宽 940=940；pageerror 0 | [mock-intraday-one-point.png](./mock-intraday-one-point.png) |

## 5. Console 与构建

- 最终 `page.reload({waitUntil: "networkidle"})` 回到默认 1M 日K 后，browser console：**total 0 / errors 0 / warnings 0**。随后的 RSI14 → 分时 → 对比最终截图脚本捕获 **pageerror=[]**。
- 唯一一次 console error 是 mock 注入 502 导致的预期网络日志：`Failed to load resource: the server responded with a status of 502 (Bad Gateway) @ http://127.0.0.1:8787/api/quant/300750?range=1W:1`；重载后总计归零。不是应用异常。
- 最终源码修改（RSI price line 标签：`axisLabelColor` + 白色 `axisLabelTextColor`，`title` 置空）后：`npx tsc --noEmit` 通过、`npm run build` 通过（vite 7.3.8、986 modules、2.10s）。根集成 10:05 再次构建，资产文件名与大小一致。
- **说明**：除四张 *-final 关键重拍图外，其余截图拍摄于同一功能代码的相邻构建；最后修改仅为 RSI 价格轴 70/30 标签去重（不影响其他视图断言）。最终构建重载后已重拍 `daily-600519-1m-final.png`、`daily-600519-rsi-final.png`、`intraday-600519-final.png`、`compare-600519-final.png`，并确认最终 Console 为 0。

## 6. 清理与范围

- 临时探针 `stock-material/.quant-ui-probe.mjs`、工作区根 `.quant-crop.py` 与 `.quant-rsi-crop.png` 已在验收后删除；本目录保留 23 张截图 + 本说明 + `browser-acceptance.json`。
- 未改后端、未改 App/theme/其它页面，未部署/推送。最终前端源码详见 `frontend/src/components/quant/`、`frontend/src/hooks/useQuant.ts`，以及对 `types.ts` / `api.ts` / `StockHero.tsx` / `MarketPage.tsx` / package 文件的限定改动。
