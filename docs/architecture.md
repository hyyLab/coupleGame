# 架构与系统说明

## 总体结构
```
浏览器 (React + Phaser)
   │  WebSocket /api/rooms/:code/ws 或 /api/match
   ▼
Worker index.ts  ── 路由 /api/*、生成房间码、静态资源回退
   ├─ Matchmaker（单独的公开真人队列，配对时创建新房间）
   │  idFromName(roomCode)
   ▼
Durable Object GameRoom（每房一实例，SQLite 存储）
   ├─ 权威 MatchState（六宿舍 + 多鬼 + 可控 rngState 随机源）
   ├─ alarm 每秒 tick（经济/建造/AI/炮塔/猛鬼/失守/关卡推进）
   └─ WebSocket Hibernation（webSocketMessage/Close/Error）
```

## 数据结构（src/game/types.ts）
- `MatchState`（根状态，`GameState` 为兼容别名）：`status: lobby | playing | ended`、`wave / highestWave`、`interLeft`、`dorms: DormState[6]`、`ghosts: GhostState[]`、`players: PlayerState[]`、`collection / pity / rngState / dropSeq / lastDrops / boxesOpened / log`。
- `DormState`：每间宿舍独立持有 `status: active | failed`、`coins / tech / teamEnergy / abyssShards`、`doorHp / doorMaxHp / doorLevel`、`bedHp / bedMaxHp / bedLevel`、`frozen`、`buildings[]`、`groundLoot[]`、`inventory[]`。**不再存在全局 doorHp / bedHp / coins / ghost。**
- `PlayerState`：`dormId`（走进宿舍后写入，准备结束锁定，重开清空）、`alive`、`isAI`、`pickupsThisWave`、`spectatingDormId`、`token / connected / lastSeen`（仅真人）。
- `GhostState`：`id`、`hp / maxHp / attack / speed`、`path`、`evolution`、`rage`、`x / y`（全局格坐标浮点）、`stun / boost`、`targetDormId`、`retargetCd`、`killCd`、`level`。
- `GroundLoot`：`id`、`dormId`、`kind: coins | tech | repair | tower | item`、`quality: common | rare | epic | legendary`、`amount`、`x / y`、`claimedBy`、`itemBaseId`。
- 旧版单宿舍持久化状态（全局 coins/doorHp/bedHp/ghost/groundLoot/buildings）由 `normalizeMatchState` 自动迁移：旧字段迁入 101 宿舍、真人迁入 101、AI 分散其余宿舍，旧字段不再保留在权威状态中。客户端与服务端同版本部署，客户端只读取新结构。

## 地图布局（src/game/catalog.ts）
- 全局 24×19 格（CELL=32px → 画布 768×608），中央走廊 x=9..14 纵贯全图，走廊顶部为猛鬼入口（8 个出生点）。
- 6 间宿舍按 2 列 × 3 行排列：101/102/201/202/301/302；每间内部 7×5 格，房门开在走廊侧墙上（入口格在门外走廊），双人床占 2 格（靠外侧墙），10 个固定建筑位（单间最多 6 座）。
- `dormFreeCells` 只返回内部非床非建筑位的 23 个空地板格，地面奖励仅从这些格子中不重复抽取。

## 服务端权威边界（worker/game.ts）
- 房间处理 `leave / continue`，外部 `ready / start` 被拒绝。游戏动作有 `spectate / upgrade-bed / upgrade-door / upgrade-building / build / sell / use-item / open-box / pickup-loot / move / bed / restart`；所有校验、扣费、随机、伤害、保底、失守与胜负均在 DO 内完成。
- 随机数：mulberry32 种子保存在 `state.rngState`，可注入、可复现（测试通过 `setSeed` 控制）。
- 广播使用 `PublicMatchState`，不传重连凭据、最后在线时间或内部随机种子。

## 六宿舍与选房
- 大厅只负责等待搭档与开局倒计时。首次开局时两名真人和四名 AI 从走廊出发，玩家有 30 秒进入宿舍并上床。关卡结束仍回大厅，双方在线后任一人可发起下一轮倒计时。
- 同宿舍角色共享本宿舍资源与建筑；`applyAction` 只允许操作自己 `dormId` 对应宿舍的建筑位/建筑/背包/奖励，跨宿舍位置一律拒绝。
- `restart`：仅在 `ended` 后允许；删除全部 AI，保留真人身份（token/连接）与图鉴/保底/开盒计数，清空选房与局内进度。

## 战斗与多鬼
- 关卡流程：`start` / `interLeft` 归零 → `spawnWave` 生成当关猛鬼与各地面奖励；tick 顺序：① 各宿舍经济/维修/冻结恢复/AI 行为 → ② 炮塔齐射（冻结宿舍不工作）→ ③ 逐只猛鬼行动 → ④ 移除被击退猛鬼 → ⑤ 床铺归零兜底检查 → ⑥ 对局结束检查 → ⑦ 全部猛鬼死亡则 `onWaveCleared`。
- 猛鬼数量：`ghostCountFor` = `1 + floor((wave-1)/2) + (35% 概率 +1)`，上限 8；总生命预算 `500×1.25^(wave-1)×(0.75+0.45×ratio)×(1+0.4×(count-1))` 再分摊到每只鬼，按目标宿舍防御构成加权选路线；力量鬼生命/攻击更高、诡影鬼移速更快。
- 寻路：全局 Dijkstra；走廊/房门/宿舍内部可通行，墙体与外部不可通行；屏障在 passWall 搜索中代价 10，优先绕行，封死时撞墙拆墙。**房门未破（`doorHp > 0`）时从门外出发的路径终点为房门格，且禁止踏入目标宿舍内部**：猛鬼只能停在门口撞门；房门被撞破（`doorHp <= 0`）后终点才变为双人床，猛鬼可进入宿舍内部。
- 房门升级：`upgrade-door` 消耗 `doorUpgradeCost(doorLevel)=150×当前等级` 金币，`doorLevel++`、`doorMaxHp += 200`、**`doorHp = doorMaxHp`（每次升级回满耐久）**；房门已破时拒绝升级与修复（维修站仅 `doorHp > 0` 生效，维修包与维修物资在门破后不可恢复门耐久，维修物资折算金币）。
- 目标：生成时随机选择存活宿舍；`retargetCd` 到期有 60% 概率改选其他存活宿舍；目标宿舍失守时立即改选；多只鬼同 tick 顺序结算，同门/同床伤害自然累加。
- 技能（怒气每秒 +6，满 100 释放）：力量【狂怒】boost=3；诡影【诡影步】passWall 路径闪现 3 格（受门阻挡规则约束，门未破无法穿门）；腐蚀【腐蚀喷涌】4 格内最近屏障 -45，否则在门口且门未破时房门 -30，门破后在宿舍内则床铺 -30；寒冰【寒潮】目标宿舍 `frozen=2`（炮塔停火 2 tick）。
- 鬼在床边（距床格 <0.35）：每秒啃床 `atk×1.2`；`killCd` 到期逐个击倒宿舍内角色（优先 AI，其次真人），之后每 14 秒再击倒一次；击倒 AI 使该鬼攻击 +（3+floor(wave/2)）、生命上限 ×1.08 并回复 12%。

## 阵亡、宿舍失守与对局结束
- `failDorm`：宿舍失守时该宿舍所有存活角色 `alive=false`、清空未领取奖励、`frozen=0`，攻击该宿舍的猛鬼立即改选目标；宿舍失守时阵亡的 AI 同样强化击杀者（或正在攻击该宿舍的鬼）。
- 宿舍失守原因：`bed`（床铺耐久归零）/ `all-dead`（全员被击倒）/ `abandoned`（席位过期释放后无人）；`door` 仅保留为 `failDorm` 兼容参数（房门归零改为「门被撞破」，猛鬼可闯入，不直接导致失守）。
- `checkMatchEnd`：所有真人 `alive=false` 时 `status=ended`、`endReason=all-humans-dead`、`highestWave=max(highestWave, wave)`；AI 阵亡或单个宿舍失守不会结束对局。
- 阵亡玩家：`applyAction` 对局内操作抛 `你已阵亡，只能观战`；可发送 `spectate` 记录 `spectatingDormId`（客户端据此切换观战视角）。
- `onWaveCleared`：`wave++`、`highestWave` 更新、所有宿舍 `resetDormForLevel`（门 1000/床 400 均 Lv1/金币 300/科技 0/建筑/奖励/背包清空、status=active）、每间宿舍发放团队能量 +1 与深渊碎片 +1、所有角色 `alive=true`、`pickupsThisWave=0`、`spectatingDormId=null`、`status=lobby`；图鉴与保底保留。双方在线后任一人可发起下一关倒计时。

## 地面奖励与 AI
- `spawnDormLoot`：每间存活宿舍 3–4 件，品质按 `lootQualityWeights(wave)` 抽取（传说 2%→12%、史诗 8%→25%、稀有 25%→40%，随关卡提升）；类型概率 金币 45% / 科技 22% / 维修 18% / 免费炮塔 8% / 道具 7%；数值随品质倍率（1/1.6/2.4/4）与关卡成长；炮塔奖励等级为 1/2/3（史诗/传说），道具奖励按品质给维修包/冰冻炸弹/电磁脉冲。
- `pickupLoot`（服务端校验）：奖励存在 → 未被领取 → 属于玩家所在宿舍 → 宿舍 active → 本关额度未满（`pickupLimit(wave)=1+floor((wave-1)/3)`）→ 写入 `claimedBy` 并结算（炮塔在空位免费建造，建筑位满折算 +60 金币；道具进共享背包；维修加门耐久）。
- AI 行为（`aiAct`）：每 4 秒从本宿舍剩余奖励中随机拾取一件（受额度限制）；每 18 秒若本宿舍金币 ≥ 80、建筑位未满且有空位则建造基础炮塔（走 `buildStructure` 统一校验与扣费，无额外资源来源）。

## 盲盒系统
- 概率表在 `src/game/catalog.ts`（每盒权重合计 10000），前端商店公示。
- 保底：全局计数，史诗间隔 ≤10、传说间隔 ≤30（强制稀有度）。
- 重复处理：道具/装饰重复时自动转化为金币（按稀有度 20/40/80/160/320）。
- 收藏图鉴与保底：`collection` / `pity` / `boxesOpened` 跟随房间持久化，跨关、跨局保留。
- 盲盒消耗所在宿舍共享资源；资源类即时结算到宿舍；道具进入宿舍共享背包；深渊盒的「猛鬼强化」作用于当前全部猛鬼。
- 道具使用按宿舍生效：维修包修本宿舍房门（房门已破时拒绝使用且不消耗）；冰冻炸弹/电磁脉冲只作用于正在攻击本宿舍的猛鬼（无目标时不消耗）。

## 联机与生命周期

- `POST /api/rooms` 生成私人房间，遇到已用房号时重试。`GET /api/rooms/:code` 只返回概要，不存在返回 404。邀请链接只带 `?room=...`，点击「一起守夜」才申请席位。
- `/api/match` 进入独立的 Matchmaker DO。等待中的 WebSocket 附件保存截止时间和私有席位，排队 60 秒超时，取消或断开即移除。队列仅配对不同、仍在线的真人，两人的新房间只接受这两份预留身份。私人房不会进入队列。
- `/api/rooms/:code/ws` 与匹配握手使用 `cg-v2` 子协议，席位通过握手协议列表传递，服务端只回显协议版本。请勿记录握手头、私有存档和浏览器会话内容。每个连接先单独收到 `welcome.selfId`，再收公开快照。前端凭该 ID 定位本人。
- 浏览器使用 sessionStorage 及当前历史条目恢复刷新前的席位，新加入时独立生成身份。恢复请求带 `resume=1`，席位过期后不能误建新身份。重连替换旧连接，旧端收到 4001 后停止重试。
- 双方在线才由 GameRoom 的 alarm 发布 3、2、1，期间有人离线会取消，重连后重新计时。意外掉线保留席位 60 秒，主动 `leave` 立即释放。全员离线暂停，空房 10 分钟后清理。私人房可在释放席位后补人，匹配房不向陌生人开放。
- `storage.put` 一起写入权威 `game` 和私有 `meta`。实例重建时 `normalizeMatchState` 迁移游戏存档，并核对存活的 WebSocket。逻辑每秒推进，移动同步间隔 200 ms。

## 测试布局
- tests/game.test.ts：六宿舍基线 10 用例（两人开局、共享床升级、建造上限/金币、抽卡保底、成长、经济、真人全灭结束）。
- tests/gacha.test.ts：概率配置、可控随机可复现、双保底、重复转化、宿舍共享背包、图鉴、共享/深渊盒、重开保留。
- tests/battle.test.ts：建造校验/寻路/屏障、猛鬼破门啃床、寒冰/维修/发生器、道具、无尽模式、宿舍失守与整局结束、地面奖励合法位置/先到先得/额度/AI 竞争、六宿舍隔离与共享、选房/锁定/容量、重开、多鬼战斗（数量/移动/同门同床/移除/下一关/换目标/四技能/成长）、阵亡与观战、奖励品质与类型、AI 伙伴行为。
- tests/match.test.ts：完整对局流程（选房→开局→6 人）、每关重置完整性、无尽 12 关推进、不同宿舍独立战斗、状态 JSON 序列化恢复、跨宿舍操作隔离、额度成长、重开流程。
- tests/room.test.ts、tests/matchmaker.test.ts、tests/client.test.ts 覆盖房间生命周期、真人配对、席位隔离及超时恢复。
- scripts/two_client_test.mjs、scripts/lobby_test.mjs 和 scripts/measure_performance.mjs 使用本地 Worker。详见 [实测记录](rework-progress-2026-12.md)。

## 已知限制
- 图鉴与房间绑定：无账号体系，收藏跟随房间持久化，换房间不共享。
- 关闭标签页或禁用会话存储后，无法保证刷新恢复。跨设备扫码需要两端均可访问的地址。
- 客户端视角：存活时固定查看自己宿舍；阵亡或对局结束后可切换查看任意宿舍。
- 数值平衡为初步设计，等待真实游玩反馈调整。
