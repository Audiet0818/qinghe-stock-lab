# 青禾行情 · 最终提交清单

- 姓名：张洋瀛
- 学号：2023212365
- 指导教师：李润楠
- 代码仓库：https://github.com/Audiet0818/qinghe-stock-lab
- 在线访问：https://qinghe-stock-lab.onrender.com/
- 数据中心：https://qinghe-stock-lab.onrender.com/#/data
- 最终一页报告：[main.pdf](report/main.pdf)
- LaTeX 源文件：[main.tex](report/main.tex)
- 运行说明：[README.md](README.md)
- 验收记录：[ACCEPTANCE.md](ACCEPTANCE.md)

## 部署信息

Render 免费 Node 服务已创建，服务 ID：srv-dc8okunlk1mc73eeum2g，新加坡区域，Node 24.16.0。前后端同源托管，不依赖本机开机。腾讯报价与同源代理日线提供真实数据，另保留独立演示模式。

免费实例闲置约 15 分钟休眠，首次访问可能需要等待启动；休眠或重部署后的临时 SQLite 自动重建。数据中心标注临时存储，应用会重新采集数据。

## 本机运行

双击[启动脚本](启动青禾行情.cmd)，或在项目目录执行 npm ci 与 npm start。交付包包含已构建前端、报告字体与 PDF，无需另外安装前端依赖即可启动。完整重建方法见运行说明。
