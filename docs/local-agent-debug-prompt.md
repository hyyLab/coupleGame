# 本地 Agent 调试任务

仓库 hyyLab/coupleGame，分支 feat/couplegame-v1。请本地沙盒调试，不要合并 main。

产品约束：两名玩家共用同一间宿舍和一张床；共同建造；猛鬼 AI 具有力量/诡影/腐蚀/寒冰进化；玩家有普通/高级/梦境/双人共享盲盒；仅使用游戏内资源、不接真钱；前端 Phaser+React+TypeScript，后端 Cloudflare Worker+Durable Objects；服务端权威结算。

任务：
1. npm install 后执行 npm run typecheck、npm test、npm run build，记录原始结果并修复错误，不得关闭 strict 或删测试。
2. 检查 React StrictMode 下 Phaser 初始化/销毁，验证画布。
3. 用本地 Wrangler/Miniflare 验证 DO WebSocket、Response 101、WebSocketPair、alarm、SQLite migration 与类型。
4. 验证房间码冲突、第三人加入、断线重连身份、宽限期、房间超时清理和状态持久化。
5. 给盲盒注入可控 RNG，验证权重合计、史诗第10次/传说第30次保底、团队池内容和重复奖励。
6. 实现冰冻持续时间等道具效果；所有可点击道具必须真实生效。
7. 完善怪物技能冷却、建筑耐久/位置交互、波次曲线、动态难度并补测试。
8. 所有动作校验玩家、状态、资源、参数和频率；客户端不得控制掉落/伤害。
9. 双浏览器真实联机、断线重连、手机窄屏和桌面测试。
10. 更新 README/架构/部署文档，区分本地通过与线上验证。

禁止合并 main、引入付费抽奖/充值/收费依赖、伪造测试或部署结果。

交付文件清单、typecheck/test/build 原始结果、DO 联机证据、未完成项和人工操作步骤。