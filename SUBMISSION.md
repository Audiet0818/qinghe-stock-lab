# 青禾行情 · 阶段 1 提交清单

## 可直接使用的内容

- 在线演示：https://audiet-pc.tail743b25.ts.net/
- 代码仓库：https://github.com/Audiet0818/qinghe-stock-lab
- GitHub 云端测试与构建：https://github.com/Audiet0818/qinghe-stock-lab/actions
- 本机预览：http://localhost:8787/
- 数据中心：https://audiet-pc.tail743b25.ts.net/#/data
- 默认真实行情：8 支 A 股、腾讯报价与日线；演示模式：12 支固定样本。
- 升级说明：[真实数据架构](UPGRADE-SPEC.md) / [后端配置](backend/LIVE-README.md)
- 一页报告：[main.pdf](report/main.pdf)
- 报告源文件：[main.tex](report/main.tex)
- 代码与运行说明：[README.md](README.md)
- 完整验收：[ACCEPTANCE.md](ACCEPTANCE.md)

在线地址经 Tailscale Funnel 提供 HTTPS，已实测首页、静态资源、搜索和 API。演示期间保持本机联网，8787 应用进程和 Tailscale 运行。它是当前可访问的演示通路，不是 Render/Vercel 独立云实例。

## 提交前补齐

1. 在 [报告源文件](report/main.tex) 的 \name 与 \studentNum 中填写姓名、学号，然后执行报告编译脚本。
2. 代码仓库已发布，URL：**https://github.com/Audiet0818/qinghe-stock-lab**。
3. Render 免费服务正在连接与部署；发布验收后将更新在线访问 URL。
4. 在线访问 URL：**https://audiet-pc.tail743b25.ts.net/**。

## 长期托管

[render.yaml](render.yaml) 与 [vercel.json](vercel.json) 已准备；从代码仓库导入对应平台即可构建。配置尚未在平台账户中完成发布。常驻服务提供启动预热与 5 分钟定时采集；跨部署保留 SQLite 时配置持久卷及 QINGHE_DB_PATH。Vercel 临时目录仅保留单实例生命周期数据，不运行常驻定时器。长期托管后更新本清单中的在线访问 URL。

## 本机演示管理

启动应用：在本项目目录执行 npm start，或双击启动脚本。查看公网映射及结束演示：

```powershell
tailscale funnel status
tailscale funnel --https=443 off
```

应用已由本次会话的“青禾行情·应用服务”终端运行；此阶段保持该终端运行即可。
