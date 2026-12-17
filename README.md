# 青禾行情 · QINGHE

浅色、小圆角 Material 股票查询、量化看板与场外情报应用。React 19 + TypeScript + MUI + Lightweight Charts 前端，Express 5 ESM 后端，接入腾讯/新浪/东方财富真实 A 股 OHLCV、腾讯分时行情、上证指数、东方财富资金流与 7 个真实 A 股/全球场外信息源，内置 MA/MACD/RSI/BOLL、6 大特殊场外因素分类、可解释金融情感与传导链分析、SQLite 结构化持久化与定时采集。

## 两种独立数据模式

- **真实行情**：腾讯财经公开报价与多源真实日线数据，覆盖现有 8 支 A 股：600519、000001、300750、600036、601318、000858、002594、600900。日期与价格来自上游实际响应；缓存标识与获取时间随响应返回。
- **演示样本**：原有 12 支确定性样本（8 A 股、3 美股、1 港股），固定时间 2026-12-02，适合离线演示和回归测试。
- 真实模式与演示模式独立选择，不在上游失败时自动把模拟价格当作真实数据返回。

## 本机运行

需要 **Node.js 22.13+，推荐 Node.js 24**，使用其内置 SQLite，无额外数据库安装。

```powershell
npm ci
npm --prefix frontend ci
npm run build
npm start
```

访问 http://localhost:8787/ ，场外情报中心为 http://localhost:8787/#/intel ，数据中心为 http://localhost:8787/#/data 。交付包包含已构建前端，也可直接双击[启动脚本](启动青禾行情.cmd)。Express 同源托管前端产物和 API；启动后在后台预热数据，行情查询也会按需采集。

开发时两个终端分别执行 `npm start` 与 `npm --prefix frontend run dev`，Vite 代理 `/api` 到 8787。默认 npm 源连接中断时可给安装命令追加 `--registry=https://registry.npmmirror.com`。

## 数据链路

```text
腾讯财经报价（GBK）/ 真实交易日日线（JSON）
                   ↓
代码与日期校验、单位换算、排序去重
                   ↓
SQLite：报价 / 历史点 / 采集任务记录
                   ↓
TTL 缓存与并发请求合并 → Express JSON API → React
```

- 报价成交量从手转换为股，市值从亿元转换为元。
- 历史序列保留真实交易日，不人工补工作日，不改写收盘价。
- 报价缓存默认 60 秒；历史默认 6 小时。定时任务默认每 300 秒运行，历史最多 2 并发。
- 手动采集、周期采集和按需采集保留状态、时间、记录数和错误信息；覆盖范围不足的并发手动请求排队，在当前任务完成后执行。
- 现有缓存可在上游暂未响应时返回并标注缓存状态，空库请求失败则返回明确业务错误。
- 默认数据文件 `data/qinghe.sqlite`，进程重启后恢复；可通过 `QINGHE_DB_PATH` 指定位置。数据文件与 WAL/SHM 不包含在源码包，启动自动建库。

## 界面

- 行情概览：代码/中文名搜索、详情、四档周期，以及日K/成交量、MA/BOLL 叠加、MACD/RSI 切换、分时均价、上证指数对比和资金流。
- 自选清单：保存在浏览器，真实和演示模式分别维护。
- 数据中心：数据源、SQLite 行数、缓存命中率、任务记录、下次运行与手动更新。
- 关于项目：展示采集、清洗、存储与接口架构。
- 延续小圆角：主卡 12px、输入 10px、按钮导航 8px、标签 6px，兼容手机。

## 量化看板

- **真实数据**：真实模式读取腾讯前复权日线与日内分时，日线在同源代理异常时依次回退腾讯 web、腾讯 ifzq 独立主机、新浪真实前复权日线与东方财富前复权 kline；每次完整历史仅使用一个实际来源，不复用演示样本。新浪按 qfq.js 因子对OHLC执行 `raw/factor`、volume由股转换为手，并在metadata标明sina来源。日K保留开高低收和成交量，分时由累计成交量/额计算每点增量与均价。
- **统一预热**：每次先计算完整最近320根日线，再截取1W/1M/3M/1Y的5/22/66/252根，避免切换周期改变同一交易日的指标值。
- **标准指标**：MA 5/20/60、成交量MA 5/20、MACD 12/26/9（柱为 `2×(DIF-DEA)`）、Wilder RSI 14、BOLL 20与总体标准差±2σ。
- **交易信号**：相对前5日均量1.8倍的放量提示，以及主板9.8%、创业板19.8%的涨跌停阈值标记；看板标明对应计算阈值与前复权数据口径。
- **交互与降级**：十字光标、滚轮/触控缩放、图例读数、窗口自适应；上证指数按首个共同交易日归一化，资金流缺失不影响主K线。演示模式继续使用独立简洁走势图，不请求真实量化接口。

## HTTP 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health?mode=live` | 真实数据服务状态 |
| GET | `/api/stocks?mode=live&query=茅台` | A 股真实报价与搜索 |
| GET | `/api/stocks/600519?mode=live&range=1Y` | 报价与真实历史序列 |
| GET | `/api/quant/600519?range=3M` | 真实OHLCV、MA/MACD/RSI/BOLL、信号、指数对比与资金流 |
| GET | `/api/quant/600519/intraday` | 真实分时价格、均价及增量成交量/额 |
| GET | `/api/data/status` | 数据源、数据库、缓存与调度状态 |
| GET | `/api/data/jobs?limit=20` | 最近采集任务 |
| POST | `/api/data/refresh` | 异步采集；JSON 可传 `symbols` |

行情接口 `mode=demo` 使用独立演示数据；为兼容阶段 1，省略 mode 仍为演示语义。前端明确传入当前模式。真实模式的区间 `1W / 1M / 3M / 1Y` 对应最近 5 / 22 / 66 / 252 个真实交易日；不足时返回实际点数。

```powershell
Invoke-RestMethod http://localhost:8787/api/data/status
Invoke-RestMethod -Method Post -Uri http://localhost:8787/api/data/refresh -ContentType application/json -Body '{"symbols":["600519"]}'
```

接口完整约定见 [量化看板契约](QUANT-SPEC.md)、[场外信号契约](SIGNAL-SPEC.md) 与 [升级契约](UPGRADE-SPEC.md)，原演示协议保留在 [阶段 1 规格](SPEC.md)。

## 验证

```powershell
npm test
npm run build
# 应用启动后执行真实网络验收
node evidence/live-smoke.mjs
```

离线测试使用固定响应和临时 SQLite，不依赖外部服务；真实验收单独记录实际来源、行情时间和响应。最终测试数、浏览器走查与截图见 [验收记录](ACCEPTANCE.md)。

## 部署

正式云端入口：https://qinghe-stock-lab.onrender.com/ ，源码：https://github.com/Audiet0818/qinghe-stock-lab 。Render 免费实例独立运行，闲置后可能休眠，访问时自动唤醒；完整提交信息见[提交清单](SUBMISSION.md)。

- **Render / 常驻 Node 实例**：使用 [render.yaml](render.yaml)，Node 24 构建并运行整个应用，适合周期采集。需要跨部署保留数据库时，将 `QINGHE_DB_PATH` 指向已挂载的持久卷；普通临时磁盘仅提供当前实例内存储。
- **Vercel**：保留 [vercel.json](vercel.json) 与 [服务函数入口](api/index.js)。真实模式使用实例临时 SQLite，跨实例/重建后的历史共享需要外部数据库；周期采集由常驻实例承担。
- 当前配置文件随源码交付，真实仓库/平台发布状态以提交清单为准。

## 报告与目录

[一页报告](report/main.pdf) 使用给定北邮模板，[LaTeX 源文件](report/main.tex) 已填写张洋瀛 / 2023212365 / 李润楠，[编译脚本](report/build.ps1) 使用 XeLaTeX。Git 仓库保留报告 PDF 与源文件；重新编译时，将课程原模板的四个字体文件放入 `report/fonts/`。完整本地交付包已包含这些字体。

```text
frontend/          React + MUI，模式切换、行情与数据中心
backend/providers/ 公开行情适配器与清洗
backend/quant/     OHLCV/分时、量化指标、缓存与独立API
backend/live/      SQLite、缓存、采集任务与调度
backend/data/      独立确定性演示样本
backend/tests/     parser、存储、接口与回归测试
api/               Vercel 服务函数入口
data/              运行时 SQLite（自动生成、不打包）
report/            模板版一页报告
evidence/          自动测试、真实网络验收与截图
```
