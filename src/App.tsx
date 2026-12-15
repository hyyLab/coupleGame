import { useEffect, useRef, useState } from "react";
import Phaser from "phaser";
import { GameScene } from "./game/GameScene";
import { RoomClient, type ConnState } from "./game/client";
import {
  BUILD_SLOTS,
  MAX_BUILDINGS,
  MAX_BUILDING_LEVEL,
  WIN_WAVE,
  boxInfo,
  buildingInfo,
  buildingUpgradeCost,
  dupeCoins,
  LOOT_POOL,
  rarityColor,
} from "./game/catalog";
import { pathNames, rarityNames } from "./game/types";
import type { BoxKind, BuildingKind, ClientAction, GameState, Loot, Rarity } from "./game/types";

const RARITY_ORDER: Rarity[] = ["common", "uncommon", "rare", "epic", "legendary"];

interface Toast {
  id: number;
  text: string;
}

export default function App() {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<GameScene | null>(null);
  const clientRef = useRef<RoomClient | null>(null);
  const seenLogs = useRef<Set<string>>(new Set());
  const lastDropSeq = useRef(0);
  const toastSeq = useRef(0);

  const [s, setS] = useState<GameState | null>(null);
  const [conn, setConn] = useState<ConnState>("closed");
  const [connDetail, setConnDetail] = useState("");
  const [room, setRoom] = useState("");
  const [name, setName] = useState("玩家");
  const [busy, setBusy] = useState(false);
  const [lobbyError, setLobbyError] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<{ x: number; y: number } | null>(null);
  const [modal, setModal] = useState<null | "shop" | "bag" | "book">(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [drop, setDrop] = useState<{ seq: number; drops: Loot[] } | null>(null);

  const pushToast = (text: string) => {
    const id = ++toastSeq.current;
    setToasts((list) => [...list.slice(-3), { id, text }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 3600);
  };

  // Phaser 初始化：进入游戏界面（.canvas 容器挂载后）再创建，StrictMode 下卸载即销毁
  const inGame = s !== null;
  useEffect(() => {
    if (!inGame) return;
    if (!mountRef.current) return;
    const scene = new GameScene();
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: mountRef.current,
      width: 624,
      height: 364,
      backgroundColor: "#111a29",
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      scene: [scene],
    });
    sceneRef.current = scene;
    scene.slotPick = (x, y) => setSelectedSlot({ x, y });
    return () => {
      game.destroy(true);
      sceneRef.current = null;
    };
  }, [inGame]);

  // 状态同步到场景；新日志转提示；新掉落转开盒动画
  useEffect(() => {
    if (!s) return;
    const scene = sceneRef.current;
    if (scene) {
      scene.setState(s);
      scene.selectedSlot = selectedSlot ?? undefined;
    }
    const fresh = s.log.filter((l) => !seenLogs.current.has(l)).reverse();
    fresh.forEach((l) => seenLogs.current.add(l));
    fresh.slice(-3).forEach((l) => pushToast(l));
    if (s.dropSeq !== lastDropSeq.current && s.lastDrops.length > 0) {
      lastDropSeq.current = s.dropSeq;
      setDrop({ seq: s.dropSeq, drops: s.lastDrops });
      const seq = s.dropSeq;
      setTimeout(() => setDrop((cur) => (cur?.seq === seq ? null : cur)), 2600);
    }
  }, [s, selectedSlot]);

  useEffect(() => () => clientRef.current?.close(), []);

  const act = (a: ClientAction) => clientRef.current?.send(a);

  async function connect(create: boolean) {
    setBusy(true);
    setLobbyError("");
    try {
      let id = room.trim().toUpperCase();
      if (create) {
        const base = (import.meta.env.VITE_API_BASE || location.origin).replace(/\/$/, "");
        const r = await fetch(new URL("/api/rooms", base), { method: "POST" });
        if (!r.ok) throw new Error("创建房间失败：请确认 Worker 已部署");
        id = ((await r.json()) as { roomId: string }).roomId;
        setRoom(id);
      }
      if (!/^[A-Z0-9]{4,8}$/.test(id)) throw new Error("房间号应为 4–8 位字母或数字");
      const c = new RoomClient();
      clientRef.current = c;
      c.subscribe((st) => setS(st));
      c.onStatus((st, detail) => {
        setConn(st);
        setConnDetail(detail ?? "");
      });
      const first = await c.connect(id, name.trim() || "玩家", pushToast);
      setS(first);
    } catch (e) {
      setLobbyError(e instanceof Error ? e.message : "连接失败");
    } finally {
      setBusy(false);
    }
  }

  function leave() {
    clientRef.current?.close();
    clientRef.current = null;
    setS(null);
    setConn("closed");
    seenLogs.current = new Set();
    lastDropSeq.current = 0;
    setModal(null);
    setSelectedSlot(null);
  }

  if (!s) {
    return (
      <main className="shell">
        <Header conn={conn} detail={connDetail} />
        <section className="connect panel">
          <label>
            玩家昵称
            <input value={name} maxLength={12} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            房间号
            <input
              value={room}
              maxLength={8}
              placeholder="创建后分享给队友"
              onChange={(e) => setRoom(e.target.value.toUpperCase())}
            />
          </label>
          <button disabled={busy} onClick={() => connect(true)}>
            创建双人房间（AI 队友补位）
          </button>
          <button className="secondary" disabled={busy} onClick={() => connect(false)}>
            加入房间
          </button>
          {lobbyError && <p className="error">{lobbyError}</p>}
          <div className="lobby-guide">
            <b>第一次玩？按这三步来</b>
            <ol>
              <li>一人点击「创建双人房间」，把生成的 5 位房间号发给队友。</li>
              <li>另一人输入房间号，点击「加入房间」。看到两位玩家都在线才算会合成功。</li>
              <li>双方进入房间后分别点击「准备」，准备人数达到 2/2，开始按钮才会亮起。</li>
            </ol>
            <small>注意：同一浏览器的普通标签页会共用玩家身份。两人同一台电脑测试时，请使用 Chrome + Edge，或一个普通窗口加一个无痕窗口。</small>
          </div>
        </section>
        <footer>双人躺平：猛鬼进化 · 服务端权威结算 · 不含任何付费抽奖</footer>
      </main>
    );
  }

  const selectedBuilding = selectedSlot
    ? s.buildings.find((b) => b.x === selectedSlot.x && b.y === selectedSlot.y)
    : undefined;
  const pityEpicLeft = Math.max(0, 10 - s.pity.epic);
  const pityLegendaryLeft = Math.max(0, 30 - s.pity.legendary);
  const readyCount = s.players.filter((p) => p.ready).length;
  const connectedCount = s.players.filter((p) => p.connected).length;
  const humanPlayers = s.players.filter((p) => !p.isAI);
  const bothReady = humanPlayers.length === 2 && humanPlayers.every((p) => p.ready);
  const pickupLimit = 1 + Math.floor((s.wave - 1) / 3);
  const myToken = (() => { try { return localStorage.getItem(`cg_token_${s.roomId}`); } catch { return null; } })();
  const myPlayer = humanPlayers.find((p) => p.token === myToken) ?? humanPlayers[0];

  const build = (kind: BuildingKind) => {
    act({ type: "build", kind, x: selectedSlot?.x, y: selectedSlot?.y });
    setSelectedSlot(null);
  };
  const openBox = (box: BoxKind) => act({ type: "open-box", box });

  return (
    <main className="shell">
      <Header conn={conn} detail={connDetail} onLeave={leave} room={s.roomId} />

      <section className="hud">
        <div><small>金币</small><b>◈ {s.coins}</b></div>
        <div><small>科技点</small><b>✦ {s.tech}</b></div>
        <div><small>团队能量</small><b>⚡ {s.teamEnergy}</b></div>
        <div><small>深渊碎片</small><b>☠ {s.abyssShards}</b></div>
        <div><small>房门</small><b>{Math.ceil(s.doorHp)}/{s.doorMaxHp}</b></div>
        <div><small>床铺</small><b>{Math.ceil(s.bedHp)}/{s.bedMaxHp}</b></div>
        <div><small>波次</small><b>第 {s.wave} 关 · 无尽模式</b></div>
        <div><small>保底进度</small><b>史诗 {pityEpicLeft} · 传说 {pityLegendaryLeft}</b></div>
      </section>

      <section className="game-panel panel">
        <div className="game-title">
          <div>
            <h2>共同宿舍 {s.roomId && `#${s.roomId}`}</h2>
            <span>双人共享资源 · AI 队友 {s.players.filter((p) => p.isAI).length}/4 · 建筑位 {s.buildings.length}/{MAX_BUILDINGS}</span>
          </div>
          <span className={`tag ${s.status}`}>
            {s.status === "playing" ? "守夜中" : s.status === "won" ? "胜利" : s.status === "lost" ? "失败" : "等待开局"}
          </span>
        </div>
        {s.status === "lobby" && (
          <div className="how-to-play">
            <b>守夜怎么玩？</b>
            <ol>
              <li>你和队友共用一张床、同一笔金币和建筑资源。</li>
              <li>猛鬼从上方房门进入，沿地图向床铺移动；你们要在它到达前击退它。</li>
              <li>开始后点击地图上的空心圆选择建筑位，再点击下方建筑按钮建造。</li>
              <li>优先建造炮塔输出；金币发生器负责持续赚钱，寒冰装置减速，维修站修门，屏障可以改变鬼的路线。</li>
            </ol>
            <small>目标：尽可能挑战更高关卡；每关结束后局内资源与建筑重置，房门或床铺耐久归零即结束。所有资源和建筑效果由两人共享。</small>
          </div>
        )}
        <div className="canvas" ref={mountRef} />
        {s.status === "playing" && (
          <p className="map-hint">操作提示：点空心圆选择空位并建造；点已有建筑查看等级与耐久，可升级或拆除。猛鬼会从上方入口实时向床铺移动。</p>
        )}

        {s.status === "playing" && (
          <section className="ground-loot panel">
            <div className="game-title">
              <h3>本关地面奖励</h3>
              <small>每人本关最多拾取 {pickupLimit} 件；每 3 关增加 1 件，先点先得。</small>
            </div>
            <div className="actions">
              {s.groundLoot.length === 0 && <small>本关奖励已被拾取完毕。</small>}
              {s.groundLoot.map((loot) => (
                <button
                  key={loot.id}
                  className="secondary"
                  disabled={Boolean(loot.claimedBy) || (myPlayer?.pickupsThisWave ?? 0) >= pickupLimit}
                  title={loot.claimedBy ? `已被 ${s.players.find((p) => p.id === loot.claimedBy)?.name ?? "其他玩家"} 拾取` : `坐标 (${loot.x},${loot.y})`}
                  onClick={() => act({ type: "pickup-loot", lootId: loot.id })}
                >
                  {loot.claimedBy ? "已领取" : loot.kind === "coins" ? `金币 +${loot.amount}` : loot.kind === "tech" ? `科技 +${loot.amount}` : `维修 +${loot.amount}`} · ({loot.x},{loot.y})
                </button>
              ))}
            </div>
            <small>已拾取 {myPlayer?.pickupsThisWave ?? 0}/{pickupLimit} 件</small>
          </section>
        )}
        <div className="players">
          {s.players.length > 0
            ? s.players.map((p) => (
                <span key={p.id} className={p.connected ? "p-on" : "p-off"}>
                  ● {p.name} · {p.isAI ? "AI 队友" : p.connected ? "在线" : "掉线"} · {p.ready ? "已准备" : "未准备"}
                </span>
              ))
            : "等待玩家加入…"}
        </div>
        {s.status === "lobby" && (
          <div className="actions">
            <button onClick={() => act({ type: "ready" })}>准备 / 取消准备</button>
            <button
              disabled={!bothReady}
              title={bothReady ? "双方已准备，可以开始" : "需要两位玩家都加入并准备"}
              onClick={() => act({ type: "start" })}
            >
              {bothReady ? "开始守夜" : `等待准备 ${readyCount}/2`}
            </button>
            <p className="ready-help">
              当前在线 {connectedCount}/2 · 已准备 {readyCount}/2。
              {s.players.length < 2
                ? "还差一位队友加入；请把房间号分享给对方。"
                : readyCount < 2
                  ? "请双方都点击「准备 / 取消准备」，开始按钮随后自动解锁。"
                  : "双方已就绪，可以开始守夜！"}
            </p>
          </div>
        )}
        {(s.status === "won" || s.status === "lost") && (
          <div className="result-banner">
            <h2>{s.status === "won" ? "🌙 挑战完成" : `💀 守夜失败 · 到达第 ${s.wave} 关`}</h2>
            <button onClick={() => act({ type: "restart" })}>再来一局（保留图鉴与保底）</button>
          </div>
        )}
      </section>

      <section className="columns">
        <div className="panel">
          <h2>建造与升级</h2>
          <p className="muted">
            {selectedSlot
              ? selectedBuilding
                ? `已选中 (${selectedSlot.x},${selectedSlot.y})：${buildingInfo[selectedBuilding.kind].name} · Lv${selectedBuilding.level} · 耐久 ${Math.ceil(selectedBuilding.hp)}/${selectedBuilding.maxHp}；可升级或拆除`
                : `已选中空位 (${selectedSlot.x},${selectedSlot.y})，点击下方建筑建造`
              : "点击地图上的建筑位可指定位置；不选则自动放置"}
          </p>
          <div className="actions">
            <button
              disabled={s.status !== "playing" || s.coins < 150 * s.bedLevel}
              title={`升级床铺：+150 床耐久，需 ${150 * s.bedLevel} 金币`}
              onClick={() => act({ type: "upgrade-bed" })}
            >
              升级双人床 Lv{s.bedLevel} · {150 * s.bedLevel} 金币
            </button>
            {(Object.keys(buildingInfo) as BuildingKind[]).map((k) => (
              <button
                className="secondary"
                key={k}
                disabled={s.status !== "playing" || s.coins < buildingInfo[k].cost || s.buildings.length >= MAX_BUILDINGS || Boolean(selectedBuilding)}
                title={buildingInfo[k].desc}
                onClick={() => build(k)}
              >
                {buildingInfo[k].name} · {buildingInfo[k].cost}
              </button>
            ))}
            {selectedBuilding && (
              <button
                className="upgrade-building"
                disabled={
                  s.status !== "playing" ||
                  selectedBuilding.level >= MAX_BUILDING_LEVEL ||
                  s.coins < buildingUpgradeCost(selectedBuilding.kind, selectedBuilding.level)
                }
                title={
                  selectedBuilding.level >= MAX_BUILDING_LEVEL
                    ? "该建筑已达到最高等级"
                    : `升级后效果增强并恢复耐久，需要 ${buildingUpgradeCost(selectedBuilding.kind, selectedBuilding.level)} 金币`
                }
                onClick={() => act({ type: "upgrade-building", x: selectedBuilding.x, y: selectedBuilding.y })}
              >
                {selectedBuilding.level >= MAX_BUILDING_LEVEL
                  ? `${buildingInfo[selectedBuilding.kind].name} 已满级`
                  : `升级 Lv${selectedBuilding.level} → Lv${selectedBuilding.level + 1} · ${buildingUpgradeCost(selectedBuilding.kind, selectedBuilding.level)} 金币`}
              </button>
            )}
            {selectedBuilding && (
              <button
                className="danger"
                onClick={() => {
                  act({ type: "sell", x: selectedBuilding.x, y: selectedBuilding.y });
                  setSelectedSlot(null);
                }}
              >
                拆除（返还 {Math.floor(buildingInfo[selectedBuilding.kind].cost * 0.5)}）
              </button>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="game-title">
            <h2>梦境盲盒</h2>
            <div className="actions">
              <button onClick={() => setModal("shop")}>开盒</button>
              <button className="secondary" onClick={() => setModal("bag")}>
                背包 {s.inventory.length > 0 ? `(${s.inventory.length})` : ""}
              </button>
              <button className="secondary" onClick={() => setModal("book")}>
                图鉴 {Object.keys(s.collection).length > 0 ? `(${Object.keys(s.collection).length})` : ""}
              </button>
            </div>
          </div>
          <p className="muted">
            仅消耗游戏资源，掉落由服务器可控随机数结算，不接入任何真实付费。已开盒 {s.boxesOpened} 次。
          </p>
          <div className="inventory">
            {s.inventory.length === 0 && <small>背包为空，去开个盲盒吧。</small>}
            {s.inventory.map((x) => (
              <button
                key={x.id}
                className="loot"
                style={{ borderColor: rarityColor[x.rarity] }}
                disabled={s.status !== "playing"}
                onClick={() => act({ type: "use-item", itemId: x.id })}
              >
                <b style={{ color: rarityColor[x.rarity] }}>
                  {rarityNames[x.rarity]} · {x.name}
                </b>
                <small>{x.description}（点击使用）</small>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="panel ghost">
        <div>
          <h2>猛鬼情报（系统 AI 控制）</h2>
          {s.ghost.hp > 0 ? (
            <p>
              路线 {pathNames[s.ghost.path]} · 进化 {s.ghost.evolution} · 生命 {Math.ceil(s.ghost.hp)}/{s.ghost.maxHp} · 攻击{" "}
              {s.ghost.attack} · 怒气 {Math.round(s.ghost.rage)}%
              {s.ghost.stun > 0 && " · ❄冻结"}
              {s.ghost.chill > 0 && " · 炮塔被冻结"}
              {s.ghost.boost > 0 && " · 狂怒强化"}
            </p>
          ) : (
            <p>{s.status === "playing" ? `休整中，下一波 ${s.interLeft} 秒后来袭` : "尚未现身"}</p>
          )}
        </div>
      </section>

      <section className="panel">
        <div className="game-title">
          <h2>守夜记录</h2>
        </div>
        <div className="logs">
          {s.log.slice(0, 6).map((x, i) => (
            <p key={i}>{x}</p>
          ))}
        </div>
      </section>

      {modal === "shop" && (
        <Modal title="梦境盲盒商店" onClose={() => setModal(null)}>
          <p className="muted">概率公示（普通/优秀/稀有/史诗/传说），史诗第 10 抽、传说第 30 抽必得保底。</p>
          {(Object.keys(boxInfo) as BoxKind[]).map((b) => {
            const info = boxInfo[b];
            const costText = [
              info.coins > 0 ? `${info.coins} 金币` : "",
              info.tech > 0 ? `${info.tech} 科技` : "",
              info.energy > 0 ? `${info.energy} 能量` : "",
              info.shards > 0 ? `${info.shards} 深渊碎片` : "",
            ]
              .filter(Boolean)
              .join(" + ");
            const afford = s.coins >= info.coins && s.tech >= info.tech && s.teamEnergy >= info.energy && s.abyssShards >= info.shards;
            return (
              <div className="box-row" key={b}>
                <div>
                  <b>{info.name}</b>
                  <small>{info.desc}</small>
                  <small className="prob">
                    {info.weights.map((w, i) => (
                      <span key={i} style={{ color: rarityColor[RARITY_ORDER[i]] }}>
                        {(w / 100).toFixed(w % 100 === 0 ? 0 : 2)}%
                      </span>
                    ))}
                  </small>
                </div>
                <button disabled={!afford} title={afford ? "开盒" : "资源不足"} onClick={() => openBox(b)}>
                  {costText || "免费"}
                </button>
              </div>
            );
          })}
        </Modal>
      )}

      {modal === "book" && (
        <Modal title="永久收藏图鉴" onClose={() => setModal(null)}>
          <p className="muted">
            重复道具与装饰自动转化为金币：{rarityNames.common} {dupeCoins.common} / {rarityNames.uncommon} {dupeCoins.uncommon} /{" "}
            {rarityNames.rare} {dupeCoins.rare} / {rarityNames.epic} {dupeCoins.epic} / {rarityNames.legendary} {dupeCoins.legendary}
          </p>
          {(["legendary", "epic", "rare", "uncommon", "common"] as const).map((r) => (
            <div key={r} className="book-group">
              <h3 style={{ color: rarityColor[r] }}>{rarityNames[r]}</h3>
              <div className="book-grid">
                {LOOT_POOL.filter((item) => item.rarity === r).map((item) => {
                  const owned = s.collection[item.id] ?? 0;
                  return (
                    <div key={item.id} className={`book-item ${owned > 0 ? "owned" : ""}`} style={{ borderColor: rarityColor[r] }}>
                      <b>{owned > 0 ? item.name : "???"}</b>
                      <small>{item.description}</small>
                      <small className="own-count">{owned > 0 ? `已收集 ×${owned}` : "未获得"}</small>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </Modal>
      )}

      {modal === "bag" && (
        <Modal title="道具背包" onClose={() => setModal(null)}>
          {s.inventory.length === 0 && <p className="muted">背包空空如也。</p>}
          {s.inventory.map((x) => (
            <div className="box-row" key={x.id}>
              <div>
                <b style={{ color: rarityColor[x.rarity] }}>{x.name}</b>
                <small>{x.description}</small>
              </div>
              <button
                disabled={s.status !== "playing"}
                onClick={() => act({ type: "use-item", itemId: x.id })}
                title={s.status === "playing" ? "使用" : "开始守夜后才能使用道具"}
              >
                使用
              </button>
            </div>
          ))}
        </Modal>
      )}

      {drop && (
        <div className="drop-overlay" onClick={() => setDrop(null)}>
          {drop.drops.map((d, i) => (
            <div
              key={d.id + i}
              className={`drop-card rarity-${d.rarity}`}
              style={{ borderColor: rarityColor[d.rarity], animationDelay: `${i * 0.18}s` }}
            >
              <div className="burst" style={{ boxShadow: `0 0 60px 10px ${rarityColor[d.rarity]}55` }} />
              <small style={{ color: rarityColor[d.rarity] }}>{rarityNames[d.rarity]}</small>
              <b>{d.name}</b>
              <span>{d.dupCoins ? `重复 → 转化 ${d.dupCoins} 金币` : d.description}</span>
              {drop.drops.length > 1 && <em>双人共享</em>}
            </div>
          ))}
        </div>
      )}

      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.text}
          </div>
        ))}
      </div>

      <footer>服务端权威结算 · Cloudflare Workers + Durable Objects · 不含真实付费</footer>
    </main>
  );
}

function Header({ conn, detail, onLeave, room }: { conn: ConnState; detail?: string; onLeave?: () => void; room?: string }) {
  return (
    <header>
      <div>
        <div className="eyebrow">CO-OP SURVIVAL · PIXEL DEFENSE</div>
        <h1>
          双人躺平 <span>· 猛鬼进化</span>
        </h1>
        <p>同床共建，双人守夜；你们成长，猛鬼也在进化。</p>
      </div>
      <div className="head-right">
        <div className={conn === "connected" ? "online" : "offline"}>
          {conn === "connected"
            ? "● 已连接"
            : conn === "reconnecting"
              ? `◐ 重连中${detail ? `（${detail}）` : ""}`
              : conn === "connecting"
                ? "◐ 连接中"
                : "○ 未连接"}
        </div>
        {onLeave && (
          <button className="secondary small" onClick={onLeave}>
            退出房间{room ? ` #${room}` : ""}
          </button>
        )}
      </div>
    </header>
  );
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="secondary small" onClick={onClose}>
            关闭
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
