# 双人躺平：猛鬼进化

双人合作宿舍塔防网页游戏。两名玩家共用一间宿舍和一张床，通过房间码异地联机，共同建造并抵御持续进化的猛鬼。

## 技术栈
- 前端：React、TypeScript、Phaser 3、Vite
- 联机：Cloudflare Workers + Durable Objects + WebSocket
- 测试：Vitest

## 本地启动前端
1. Node.js 20+
2. npm install
3. npm run dev

前端开发服务器默认不包含联机 API。部署 Worker 后设置 VITE_API_BASE，或通过本地代理把 /api 转发到 Worker。

## 检查命令
- npm run typecheck
- npm test
- npm run build

## 部署与调试
查看 docs/deployment.md 和 docs/local-agent-debug-prompt.md。

## 当前状态
这是第一轮垂直切片代码，尚未在本地沙盒执行构建、测试，也未进行 Cloudflare 线上部署。请勿将代码提交视为验证通过。
