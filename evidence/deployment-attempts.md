# 在线演示部署验证记录（deployment agent）

- 时间：2026-12-03 17:35–17:45（Asia/Shanghai）
- 范围：只写 `stock-material/.tools/deployment/**` 与本文；未修改应用代码/配置；未使用任何账号凭据；未 commit/push。
- 结论：**已获得真实可公网访问的 HTTPS 地址**，并完成从公网入口 IP 的端到端验证（含证书校验、API、静态资源、浏览器渲染）。

## 一、可用地址（当前有效）

```
https://audiet-pc.tail743b25.ts.net/
```

- 入口：Tailscale Funnel（本机已登录的 tailnet `tail743b25.ts.net`，节点 `audiet-pc`，Tailscale 1.104.7，BackendState=Running）
- 后端映射：`http://127.0.0.1:8787`（Express 服务，需保持运行）
- 启用命令（已执行，退出码 0）：
  ```
  & 'C:/Program Files/Tailscale/tailscale.exe' funnel --bg 8787
  ```
  输出：
  ```
  Available on the internet:
  https://audiet-pc.tail743b25.ts.net/
  |-- proxy http://127.0.0.1:8787
  Funnel started and running in the background.
  ```
- 查看状态：`tailscale funnel status` → `https://audiet-pc.tail743b25.ts.net (Funnel on) |-- / proxy http://127.0.0.1:8787`
- 关闭演示映射：`tailscale funnel --https=443 off`（或 `tailscale funnel reset`）
- 持久性：配置写入 tailscale serve 配置，tailscaled 重启后仍生效；机器休眠/断网期间地址不可用。

### 公网路径验证（不经本机 MagicDNS，直接连公网入口 IP + SNI）

```
AliDNS 解析 audiet-pc.tail743b25.ts.net -> 103.84.155.217, 103.84.155.153
TLS: issuer=Let's Encrypt  subject=audiet-pc.tail743b25.ts.net  SAN=DNS:audiet-pc.tail743b25.ts.net（默认校验通过，未关闭 verify）
GET https://103.84.155.217/api/health (Host/SNI=audiet-pc.tail743b25.ts.net) -> 200 application/json
     {"status":"ok","service":"qinghe-api","dataSource":"mock","asOf":"2026-12-02T15:00:00+08:00"}
GET https://103.84.155.153/api/health -> 200 同上
GET /            -> 200 text/html 1213B  <title>青禾行情…
GET /assets/index-BRlGoXB4.js       -> 200 68231B
GET /assets/vendor--Wr6xog4.js      -> 200 25547B
GET /assets/vendor-react-vXFP8ny9.js-> 200 234127B
GET /assets/vendor-mui-pQU4Jl2T.js  -> 200 193427B
GET /assets/index-Dt3ruM8a.css      -> 200 1613B
GET /api/stocks -> 200 application/json 1816B
```

浏览器（Playwright Chromium）打开该 URL：标题「行情概览 · 青禾行情」，路由到 `/#/market`，侧栏显示「接口已连接 / 模拟行情 · 固定样本 / 截至 2026-12-02 15:00」，页面与 API 均正常渲染。

复现脚本：[funnel-verify.mjs](funnel-verify.mjs)（公网 IP + SNI + 证书）、[funnel-assets.mjs](funnel-assets.mjs)（静态资源与 API）；验证日志：[public-https.txt](public-https.txt)、[public-assets.txt](public-assets.txt)。

## 二、失败尝试（真实错误原文）

| # | 方式 | 入口/命令 | 结果 |
|---|------|-----------|------|
| 1 | cloudflared quick tunnel 17:37:03 | `cloudflared tunnel --url http://localhost:8787 --no-autoupdate --protocol http2` | `failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": EOF` |
| 2 | cloudflared 重试 17:39:21 | 同上 | 同上 EOF（重试无效） |
| 3 | 直连 Cloudflare 隧道 API | `fetch POST https://api.trycloudflare.com/tunnel` | `429 Too Many Requests` body `{"success":false,"result":null,"errors":[{"code":10000,"message":"Tunnelstore request failed"}]}`（与 root 之前一致，IP 级限流） |
| 4 | serveo SSH :22 | `ssh -R 80:localhost:8787 serveo.net` | `kex_exchange_identification: Connection closed by remote host` / `Connection closed by 37.27.37.254 port 22` |
| 5 | serveo SSH :443 | `ssh -p 443 -R 80:localhost:8787 serveo.net` | 同上，端口 443 |
| 6 | localhost.run | `ssh -R 80:localhost:8787 nokey@localhost.run` | `Connection closed by 54.82.85.249 port 22` |
| 7 | tuns.sh (sish) | `ssh -R 80:localhost:8787 tuns.sh` | `Connection closed by 37.120.183.130 port 22` |
| 8 | pinggy | `ssh -p 443 -R0:localhost:8787 a.pinggy.io` | 首次被关闭；复测握手成功（server banner `SSH-2.0-Pinggy.IO`）后 `audiet@a.pinggy.io: Permission denied (publickey,password)` → 免费匿名通道已要求认证，无最多余手段（不生成/扫描密钥，守边界） |
| 9 | tunnelmole 2.4.3 | `node node_modules/tunnelmole/dist/bin/tunnelmole.js 8787` | `FetchError: request to https://service.tunnelmole.com/tunnelmole-log-telemetry failed, reason: read ECONNRESET` → 进程退出；重试 `Client network socket disconnected before secure TLS connection was established` |
| 10 | localtunnel 2.0.2 | `node node_modules/localtunnel/bin/lt.js --port 8787` | 拿到 `your url is: https://ready-clouds-taste.loca.lt`，但本机访问该域 TLS `ECONNRESET`（plain 与 `bypass-tunnel-reminder` 头均失败）；且 loca.lt 需访客输入公网 IP 密码页 → 不可用 |
| 11 | npx 直装（npmjs） | `npx localtunnel / npx tunnelmole` | `npm error code ECONNRESET … network request to https://registry.npmjs.org/… failed`（npmjs 被 RST，改用 registry.npmmirror.com 成功） |
| 12 | **Tailscale Funnel** | `tailscale funnel --bg 8787` | **成功**，见第一节 |

## 三、网络层诊断（为什么只有 Funnel 成）

- 探测中部分 TCP 可建立连接，随后在 TLS/SSH 握手阶段出现连接重置。具体中间网络设备与重置原因未进一步确认；本文仅记录观测结果。
- TLS 矩阵（`.tools/deployment/tls-matrix.mjs`）：
  - 可达：`trycloudflare.com` 200、`tuns.sh` 302、`tunnelmole.net` 303、`region1.v2.argotunnel.com:7844` TLS1.3、`region2.v2.argotunnel.com:7844` TLS1.3、`registry.npmmirror.com`、`github.com:443`
  - TLS 被 RST：`api.trycloudflare.com`（间歇，3 次探测 1 成 2 败）、`service.tunnelmole.com`、`localtunnel.me`、`ready-clouds-taste.loca.lt`、`serveo.net`、`pinggy.io`、`a.pinggy.io`、`localhost.run`、`ngrok.com`
- SSH 探测（`.tools/deployment/ssh-dpi-test.mjs`）：客户端发出 `SSH-2.0-…` banner 后对端即关连接，**连 github.com:22 也如此**；但 a.pinggy.io:443 偶发能返回完整 banner 与 KEX 数据 → 观测到不同目标和不同时间结果不一致。
- 因此：所有 SSH 反隧道（serveo/localhost.run/tuns.sh/pinggy）、tunnelmole、localtunnel、cloudflared quick tunnel 在本网络下均不可依赖；Tailscale Funnel 使用既有的 443 出站 + Tailscale 自有中继，本次端到端验证通过。

## 四、交付与后续

- 演示期间：保持 `node backend/server.js`（8787）与 tailscaled 运行即可；地址 `https://audiet-pc.tail743b25.ts.net/`。
- 演示结束：`tailscale funnel --https=443 off`，避免长期暴露本机 8787。
- 服务范围：Express 提供前端静态文件与只读模拟行情 API。
- 若要“正式部署”（非临时隧道）建议：
  1. Cloudflare Named Tunnel + 自有域名（需 Cloudflare 账号，最稳，无 quick tunnel 限流）；
  2. Render：仓库已有 `render.yaml`，登录后 Blueprint 部署（需账号）；
  3. Vercel：`vercel.json` 已有，前端静态 + `api/` 函数（需平台账号；项目已包含 Express 服务函数适配入口）；
  4. GitHub Pages 仅能托管静态前端，API 需另置。
  以上均需账号登录，本机 `gh auth status` 未登录，未执行。

## 五、产物清单（`.tools/deployment/`）

- `netprobe.mjs`：13 个候选隧道域名的 DNS+TCP 探测
- `ssh-dpi-test.mjs`：SSH banner 层探测（证明 kex 阶段被切断）
- `cf-api-probe.mjs` / `cf-retry-probe.mjs`：Cloudflare quick tunnel API 429/EOF 与边缘 7844 可达性
- `tls-matrix.mjs`：13 主机 TLS+HTTP 可达性矩阵
- `tunnel-svc-probe.mjs` / `lt-probe.mjs`：tunnelmole/localtunnel 服务与已发地址探测
- `funnel-verify.mjs` / `funnel-assets.mjs`：Funnel 公网入口验证（DNS→公网 IP→TLS 证书→health/静态资源）
- `cf-retry.ps1`：cloudflared 6 次重试脚本（**未实际执行**：PowerShell 5.1 以 ANSI 读取无 BOM UTF-8，中文路径被乱码成 `瀛︿範…`，报 `FileNotFoundException`；教训：ps1 需 UTF-8 with BOM 或用 `$PSScriptRoot` 相对路径）
- `node_modules/`（localtunnel 2.0.2、tunnelmole 2.4.3，来自 npmmirror）
