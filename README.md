# 双人躺平：猛鬼进化

双人合作宿舍塔防网页游戏。两名玩家共用一间宿舍和一张床，通过房间码异地联机，共同建造并抵御持续进化的猛鬼。

## 技术栈
- 前端：React 19、TypeScript、Phaser 3、Vite
- 联机：Cloudflare Workers + Durable Objects（WebSocket Hibernation）+ Workers Assets
- 测试：Vitest（当前 60 个用例）+ 双客户端联机冒烟脚本

## 检查命令
- npm run typecheck
- npm test
- npm run build
- node scripts/two_client_test.mjs [BASE_URL]  # 需先启动 wrangler dev 或指向线上地址

## 本地运行（前后端一体）
1. Node.js 20+
2. npm install && npm run build
3. npm run dev:worker   # http://localhost:8787，同端口同时提供前端与 /api
4. 两台设备/两个浏览器分别打开 http://<本机IP>:8787，一人创建房间，另一人输入房间号加入

开发模式（前端热更 + API 反代）：`npm run dev:worker` 与 `npm run dev` 同时运行，Vite 会把 /api 反代到 8787。

## 玩法要点（服务端权威结算）
- 共享经济：金币/科技点/团队能量/深渊碎片全部团队共有。
- 五种建筑真实生效且均可升级至 Lv5：升级费用为基础造价 × 当前等级；升级同时增加耐久。炮塔（3.5 格内每秒 12×等级伤害）、寒冰（2.5 格内减速从 45% 逐级增强至 80%）、维修站（每秒修门 2×等级）、金币发生器（每秒 +2×等级）、强化屏障（阻挡路线，可被猛鬼拆毁）。
- 猛鬼由系统 AI 控制：每秒行动，BFS 寻路，被屏障堵死会撞门或拆墙；四种进化路线（力量/诡影/腐蚀/寒冰）各有技能与冷却（怒气 100 释放）。
- 十波守夜胜利；房门或床铺耐久归零失败；波次与动态难度随团队战力自适应。
- 盲盒：普通/高级/梦境/双人共享/猛鬼深渊五种，五档品质，概率在商店公示；史诗第 10 抽、传说第 30 抽保底；重复道具与装饰自动转化金币；装饰永久入图鉴；深渊碎片由波次奖励获得。
- 不接入真钱充值，不引入付费抽奖。

## 部署
查看 docs/deployment.md。单 Worker 同时托管前端静态资源与 API（Workers Assets + Durable Objects），免费额度内可运行。

## 当前状态
- 历史基线验证：此前版本曾完成 typecheck / test / build、workerd 双客户端冒烟与无头浏览器双人流程验证。
- 当前待复验：提交 `d36ceb3` 及后续提交新增建筑升级、寻路修复和席位释放逻辑；这些新改动尚未在本地执行 typecheck / test / build，也尚未做浏览器或真实双设备验收。
- 线上部署：尚未用真实 Cloudflare 账号执行，请按 docs/deployment.md 操作后以线上冒烟脚本复核，勿将本地结果视为线上结论。
