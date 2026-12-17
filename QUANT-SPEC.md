# 青禾行情 · 阶段3量化看板契约（QUANT-SPEC）

## 目标与边界
- 在现有真实/演示双模式、7源场外情报与SQLite持久化之上增加独立量化模块，不改旧 `/api/stocks` 与 `/api/intel` 响应形状。
- live量化只使用真实上游；demo继续使用既有确定性样本和原PriceChart，不伪装真实K线。
- 主行情：腾讯 proxy.finance.qq.com 前复权日线为首选，腾讯 web.ifzq、腾讯 ifzq.gtimg.cn、真实新浪前复权日线与东方财富前复权 kline 依次回退；分时使用腾讯 proxy；上证指数对比固定 sh000001 / 东财 1.000001；资金流向使用东方财富 push2his。每次完整历史只取一个实际来源，不跨源拼接。
- 前端新增 lightweight-charts@5.4.0；保持浅色Material、小圆角、无防御性文案。

## 已实测真实接口（2026-12-17 09:05 +08）
- 日线 `https://proxy.finance.qq.com/ifzqgtimg/appstock/app/fqkline/get?param=sh600519,day,,,320,qfq` HTTP200；行 `[date,open,close,high,low,volume]`，volume单位手。必须取row[0..5]，忽略尾部分红对象。
- 分时 `https://proxy.finance.qq.com/ifzqgtimg/appstock/app/minute/query?code=sh600519` HTTP200；`data[code].data.date=YYYYMMDD`，`data[code].data.data` 行 `HHmm price cumulativeVolume cumulativeAmount`。成交量手、成交额元。增量=max(0,current-prev)，首条增量=首条累计。均价=averagePrice=cumulativeAmount/(cumulativeVolume*100)（当日累计成交均价），累计量为0时null；volume/amount仍保留每点增量。
- 指数 `...fqkline/get?param=sh000001,day,,,320,qfq` HTTP200，name上证指数。
- 资金 `https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=320&klt=101&secid=1.600519&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65` HTTP200；行顺序 date,mainNet,smallNet,mediumNet,largeNet,superLargeNet,...，金额元。secid上海1./深圳0.。缺失记 `-`，解析为 `null` 并保留该日point，不得转0。
- 新浪raw `https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh600519&scale=240&ma=no&datalen=320` 返回JSON数组、320根已完成交易日OHLCV，volume股；股票同时读取 `https://finance.sina.com.cn/realstock/company/sh600519/qfq.js`，按AkShare口径对OHLC执行 `raw / factor`，factor取不晚于交易日的最新除权记录，价格round2、volume/100转为手。指数sh000001无复权因子，raw OHLC直接保留、volume/100。新浪asOf=null，provider=sina；其乘法复权与腾讯加法复权在早期交易日存在口径差异，最近因子1区间一致，禁止混拼。

## 新文件与写入分工
- quant-data子智能体：`backend/quant/provider.js`、`backend/tests/quant-provider.test.js`。
- quant-core子智能体：`backend/quant/indicators.js`、`backend/quant/service.js`、`backend/quant/routes.js`、`backend/tests/quant-indicators.test.js`、`backend/tests/quant-service.test.js`、`backend/tests/quant-routes.test.js`。
- quant-frontend子智能体：`frontend/src/components/quant/**`、`frontend/src/hooks/useQuant.ts`、`frontend/src/pages/MarketPage.tsx`、必要的 `frontend/src/types.ts`、`frontend/src/api.ts`、`frontend/package.json` 与lock。不得改App/theme/其它页面。
- lead：`backend/app.js`集成、根文档、CI、部署与最终验收；如子任务范围冲突由lead修改。

## Provider接口（quant-data）
`createQuantProvider({fetch=globalThis.fetch,timeoutMs=6000,retries=1,now}?)` 返回：
- `fetchDaily(symbol,{signal}?) -> {stock,candles,asOf:string|null,provider:"tencent"|"sina"|"eastmoney",adjustment:"qfq"}`；仅现有8支真实A股，非法代码抛量化ProviderError。腾讯股票必须有非空 qfqday，新浪股票必须使用qfq.js完成真实复权，东财必须 fqt=1，均不得把未复权 day 标成 qfq；指数允许使用 day。qt[30] 缺失或非法、或新浪/东财未提供时间时 asOf=null，不伪造收盘时间。
- `fetchIntraday(symbol,{signal}?) -> {stock,date,previousClose,points,asOf,provider:"tencent"}`；point `{time:"HH:mm",price,cumulativeVolume,cumulativeAmount,volume,amount,averagePrice}`。
- `fetchBenchmark({signal}?) -> {symbol:"000001",name:"上证指数",candles,asOf,provider:"tencent"|"sina"|"eastmoney"}`；内部固定腾讯/新浪 sh000001 / 东财 1.000001，避免与平安银行混淆。
- `fetchFundFlow(symbol,{signal}?) -> {points:[{date,mainNet,smallNet,mediumNet,largeNet,superLargeNet}],asOf:null,provider:"eastmoney"}`。
- 所有输出严格校验、日期升序去重、数值有限、OHLC非负、close>0、high>=max(open,close,low)、low<=min(open,close,high)，volume>=0。空数据/坏JSON/HTTP错误使用可识别错误码与retryable。

## 指标（quant-core）
`calculateIndicators(candles)` 输入完整升序 candles，输出与输入等长：
- `ma5/ma20/ma60`：简单移动平均，不足周期为null。
- `volumeMa5/volumeMa20`：同上，单位手。
- `macd:{dif,dea,histogram}`：EMA(12,26,9)，首条以首收盘初始化，histogram=2*(DIF-DEA)。
- `rsi14`：Wilder RSI14；前14项null，首个值使用第1..14个涨跌，之后Wilder平滑；avgLoss=0且avgGain>0为100，反向为0，两者均0为50。
- `boll:{middle,upper,lower}`：20日SMA±2倍总体标准差（除以N），不足20为null。
- `signals`：`volume_spike` 当当前量>=前5日均量1.8倍（前5日不含当前）；`limit_up/limit_down` 主板阈值9.8%、创业板(300/301)19.8%，按相邻前复权收盘变化率识别；含 `{date,type,direction,value,label}`。value分别存量比/涨跌幅%。
- 纯函数，不修改输入；NaN/Infinity不得进入JSON。

## API
### GET `/api/quant/:symbol?range=1W|1M|3M|1Y`（默认3M）
200 JSON：`{symbol,stock,range,adjustment:"qfq",asOf,fetchedAt,candles,indicators,signals,benchmark,fundFlow,metadata}`。
- 在完整320根上算指标，再统一按 1W=5、1M=22、3M=66、1Y=252 根截取 candles 和每个指标数组，保证窗口前预热正确。
- `benchmark:{symbol:"000001",name:"上证指数",points:[{date,stock,index,relative}]}`；stock/index均为可见窗口首个共同交易日=0的累计收益%，relative=stock-index。无对比数据points=[]。
- `fundFlow:{provider:"eastmoney",status:"ok"|"unavailable",points:[...visible dates...]}`；资金失败不影响主K线，金额保持元，前端格式化。
- metadata `{dailyProvider:"tencent"|"sina"|"eastmoney",benchmarkProvider:"tencent"|"sina"|"eastmoney",volumeUnit:"lots",priceUnit:"CNY",cache:{...},warmupBars:320}`。
- 内存TTL/单飞缓存：完整日线/指数/资金30s，实时分时15s；以symbol为键，失败短负缓存5s；进程重启自动失效。不得污染旧live store。
### GET `/api/quant/:symbol/intraday`
200：`{symbol,stock,date,previousClose,points,asOf,fetchedAt,metadata:{provider:"tencent",volumeUnit:"lots",amountUnit:"CNY",cache}}`。
- 400未知代码/非法range；429等待中任务；502上游失败；统一 `{error:{code,message}}`。 AbortError不返502。

## 前端
- 在MarketPage真实模式StockHero之后、StockIntelPanel之前插入 `<QuantBoard symbol range onRangeChange />`；demo不请求新API。真实模式StockHero通过 `showPriceChart=false` 隐藏旧PriceChart和旧区间控件，QuantBoard统一负责range，避免折线与K线重复。
- 标题“量化看板”；日K/分时/对比三个视图。日K主窗格蜡烛+MA5/20/60可切换+BOLL可切换；成交量独立下窗格，红涨绿跌，显示MA5量。副指标Tabs：MACD / RSI14 / 无；MACD含DIF/DEA/柱，RSI含30/70参考线。
- 分时显示价格、均价、前收参考线和独立量柱；对比显示个股/上证指数归一化收益与相对收益数字。
- 显示最新 MA5、MA20、RSI14、MACD、主力净流入卡片；近5日资金流向紧凑表；消费 `signals` 展示区间异常量/涨跌停日期与数值。数据点不足显示“该周期尚无足够样本”，不是错误。
- Lightweight Charts必须ResizeObserver自适应、实例/订阅完整清理、跨hair tooltip、滚轮/触摸缩放与拖动；时间用业务日字符串，不把UTC时区位移带入日期。
- 控件键盘可用，图表有aria-label与文本摘要/最近数据表；桌面与390px移动无页面横向溢出。API加载/错误沿用现有友好反馈，不写防御性文案。

## 验收
- 旧188测试不回归；新增数学已知向量、 warmup、空输入、除零、非法行、超时/501/空数据、单飞、TTL、缓存隔离、range切片、资金失败降级、路由参数测试。
- `npm test`、`npm run build`通过；真实600519至少66根3M，按metadata实际来源复核OHLCV与复权公式；分时真实日期与点数；指标长度等于candles。
- 浏览器日K/量柱/MA/BOLL/MACD/RSI、分时、对比、股票切换、range切换、tooltip/缩放、移动端均验收。
- GitHub main推送、CI通过、Render重启后真实API与页面验收，更新README/SUBMISSION/ACCEPTANCE和阶段3交付包。
