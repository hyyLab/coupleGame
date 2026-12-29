# 部署指南（免费方案）

## 架构
单个 Cloudflare Worker 承载全部内容：
- `worker/index.ts` 处理 `/api/*`（REST + WebSocket 升级）
- `[assets]` 直接托管 `dist/`（SPA 回退），前端与 API 同源，无需 CORS 与 Pages
- Durable Object `GameRoom`（v1）承载每间房的状态与 alarm，`Matchmaker`（v2）独立处理真人排队。保留两个 SQLite 迁移标签及对应绑定。

免费额度要点（以官方文档为准，可能调整）：
- Workers Free：每日 10 万次请求；DO 请求与 WebSocket 消息计入其中。
- Durable Objects（SQLite）已在免费计划开放；alarm 唤醒计入 DO 请求。
- 本项目走秒 alarm 仅在「游戏中且有人在线」时持续，其余时间休眠，可显著省额度。
- WebSocket：Workers 原生支持，DO Hibernation API 空闲连接不占内存。

## 步骤
1. `npm install`
2. `npm run build`（生成 dist/，assets 目录必须存在）
3. `npx wrangler login`
4. `npx wrangler deploy`
5. 访问输出的 `https://couplegame-api.<你的子域>.workers.dev/`
   - 页面应能打开（静态资源）
   - `curl https://…/api/health` 返回 `{"ok":true,…}`
6. 两台设备访问同一 HTTPS 地址。房主点击「邀请搭档一起玩」，另一台扫码或打开分享链接，点击「一起守夜」后核对倒计时、局内同步和刷新恢复。
7. 双方退出后再测快速匹配、取消和重新配对。自动冒烟脚本仅允许本机地址。

## 更新发布
改完代码后 `npm run build && npx wrangler deploy`。首次部署会自动应用 `[[migrations]]` 中的 SQLite DO 迁移；后续不要改动已有的 migration tag。

## 可选：Git 自动部署
在 Cloudflare 控制台连接 GitHub 仓库，构建命令 `npm ci && npm run build`，部署命令保持 Workers（Pages 与 Workers 二选一即可；本项目已用 Workers Assets，无需 Pages）。

## 验收区分
- 本地验收使用 wrangler dev、`npm run test:two` 和 `npm run test:lobby -- --timeout`。
- 线上验收需要单独完成上述邀请和匹配流程，并使用两台真实设备联机完成一局。
- 在执行第 4 步之前，任何结论都只能表述为本地验证。
