# 免费部署指南

## Worker 与 Durable Objects
1. 安装 Node.js 20+，运行 npm install。
2. 登录 Cloudflare：npx wrangler login。
3. 执行 npx wrangler deploy。
4. 检查部署域名的 /api/health。
5. 将 Worker HTTPS 地址设置为前端构建环境变量 VITE_API_BASE。

## Pages 前端
在 Cloudflare Pages 连接仓库，生产分支暂选 feat/couplegame-v1；构建命令 npm ci && npm run build；输出目录 dist。配置 VITE_API_BASE 为 Worker 地址后重新部署。

免费额度并非无限，平台政策可能变化。部署前需在 Cloudflare 控制台核实账户对 SQLite Durable Objects 的免费额度和资格，并测试 WebSocket 跨域、迁移和空闲行为。无需购买自定义域名，可先使用平台子域名。

当前尚未使用真实 Cloudflare 账号部署验证。