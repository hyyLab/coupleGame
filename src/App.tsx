import { useEffect, useRef, useState } from "react";
import Phaser from "phaser";
import { GameScene } from "./game/GameScene";
import { RoomClient, type ConnState } from "./game/client";
import {
  BED_REACH,
  DORM_LAYOUTS,
  DOOR_UPGRADE_HP,
  MAX_BUILDINGS,
  MAX_BUILDING_LEVEL,
  PICKUP_RANGE,
  bedUpgradeCost,
  boxInfo,
  buildingInfo,
  buildingUpgradeCost,
  doorUpgradeCost,
  dormAtCell,
  dormLayout,
  dupeCoins,
  LOOT_POOL,
  lootQualityCss,
  pathColor,
  pickupLimit,
  rarityColor,
} from "./game/catalog";
import { lootKindNames, lootQualityNames, pathNames, rarityNames } from "./game/types";
import type {
  BoxKind,
  BuildingKind,
  ClientAction,
  DormState,
  GhostPath,
  Loot,
  MatchState,
  Rarity,
} from "./game/types";

const RARITY_ORDER: Rarity[] = ["common", "uncommon", "rare", "epic", "legendary"];
const QUALITY_ORDER = ["common", "rare", "epic", "legendary"] as const;

const pathHex = (p: GhostPath) => `#${pathColor[p].toString(16).padStart(6, "0")}`;

function difficultyLabel(wave: number): string {
  if (wave <= 2) return "轻松";
  if (wave <= 5) return "紧张";
  if (wave <= 9) return "危险";
  return "噩梦";
}

function barColor(ratio: number): string {
  return ratio > 0.5 ? "#7ac74f" : ratio > 0.25 ? "#ffd36a" : "#e66b75";
}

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
  const clickRef = useRef<(x: number, y: number) => void>(() => {});
  /** 当前移动方向输入（客户端只发方向意图，位置由服务端权威积分） */
  const moveDirRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const sendMoveRef = useRef<(dx: number, dy: number) => void>(() => {});
  const canMoveRef = useRef(false);

  const [s, setS] = useState<MatchState | null>(null);
  const [conn, setConn] = useState<ConnState>("closed");
  const [connDetail, setConnDetail] = useState("");
  const [room, setRoom] = useState("");
  const [name, setName] = useState("玩家");
  const [busy, setBusy] = useState(false);
  const [lobbyError, setLobbyError] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<{ x: number; y: number } | null>(null);
  const [spectateDormId, setSpectateDormId] = useState<string | null>(null);
  const [modal, setModal] = useState<null | "shop" | "bag" | "book">(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [drop, setDrop] = useState<{ seq: number; drops: Loot[] } | null>(null);
  const [isTouch, setIsTouch] = useState(false);

  const pushToast = (text: string) => {
    const id = ++toastSeq.current;
    setToasts((list) => [...list.slice(-3), { id, text }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 3600);
  };

  // 渲染倍率：让画布后备像素 ≥ 容器 CSS 宽 × 设备像素比（向上取整到 0.05，限制在 1~2.5，兼顾清晰度与移动端性能）
  const readScale = (el?: HTMLElement | null) => {
    const cssW = el?.clientWidth || Math.min(Math.max(window.innerWidth - 32, 320), 960);
    const want = (cssW * (window.devicePixelRatio || 1)) / 768;
    return Math.min(2.5, Math.max(1, Math.ceil(want * 20) / 20));
  };
  const [renderScale, setRenderScale] = useState(() => readScale(null));
  useEffect(() => {
    const onResize = () => setRenderScale(readScale(mountRef.current));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Phaser 初始化：仅在非大厅状态渲染 .canvas 容器，容器挂载后再创建；StrictMode 下卸载即销毁
  const inGame = s !== null && s.status !== "lobby";
  useEffect(() => {
    if (!inGame) return;
    if (!mountRef.current) return;
    // 容器挂载后按真实宽度重新测量渲染倍率，若与当前值不同则触发一次重建
    const measured = readScale(mountRef.current);
    if (Math.abs(measured - renderScale) > 0.01) {
      setRenderScale(measured);
      return;
    }
    const scene = new GameScene(renderScale);
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: mountRef.current,
      // Phaser 3 没有 resolution 配置项：用 逻辑尺寸×渲染倍率 作为画布后备分辨率，场景内相机 zoom=渲染倍率 还原世界坐标
      width: 768 * renderScale,
      height: 608 * renderScale,
      backgroundColor: "#0c1421",
      antialias: true,
      roundPixels: false,
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      scene: [scene],
    });
    sceneRef.current = scene;
    scene.cellClick = (x, y) => clickRef.current(x, y);
    return () => {
      game.destroy(true);
      sceneRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inGame, renderScale]);

  // 派生身份与视角（在渲染阶段计算，供 effect 与事件处理共用）
  const myToken = s
    ? (() => {
        try {
          return localStorage.getItem(`cg_token_${s.roomId}`);
        } catch {
          return null;
        }
      })()
    : null;
  const humans = s ? s.players.filter((p) => !p.isAI) : [];
  const me = humans.find((p) => p.token === myToken) ?? humans[0];
  const myDorm: DormState | undefined = s && me?.dormId ? s.dorms.find((d) => d.id === me.dormId) : undefined;
  const alive = Boolean(me?.alive);
  const canAct = Boolean(s && s.status === "playing" && alive && myDorm?.status === "active");
  /** 是否已上床：上床后本关内不可自由移动（仍可建造/升级/使用道具），过关后恢复 */
  const myInBed = Boolean(me?.inBed);
  const canMove = canAct && !myInBed;
  canMoveRef.current = canMove;
  /** 是否已走到自己宿舍的床边（与床格中心距离 ≤ BED_REACH） */
  const nearBed = Boolean(
    me &&
      myDorm &&
      typeof me.x === "number" &&
      typeof me.y === "number" &&
      dormLayout(myDorm.id).bed.some(
        (b) => Math.hypot((me.x as number) - (b.x + 0.5), (me.y as number) - (b.y + 0.5)) <= BED_REACH,
      ),
  );
  let viewDormId = "";
  if (s) {
    if (s.status === "playing" && alive && myDorm) {
      viewDormId = myDorm.id;
    } else {
      const chosen = spectateDormId ? s.dorms.find((d) => d.id === spectateDormId) : undefined;
      if (chosen) viewDormId = chosen.id;
      else if (myDorm && myDorm.status === "active") viewDormId = myDorm.id;
      else viewDormId = (s.dorms.find((d) => d.status === "active") ?? myDorm ?? s.dorms[0]).id;
    }
  }
  const viewDorm: DormState | undefined = s ? (s.dorms.find((d) => d.id === viewDormId) ?? s.dorms[0]) : undefined;

  // 状态同步到场景；新日志转提示；新掉落转开盒动画
  useEffect(() => {
    if (!s) return;
    const scene = sceneRef.current;
    if (scene && viewDormId) {
      scene.selfId = me?.id;
      scene.setState(s, viewDormId, selectedSlot);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, viewDormId, selectedSlot, renderScale]);

  // 切换视角时清空选址
  useEffect(() => {
    setSelectedSlot(null);
  }, [viewDormId]);

  useEffect(() => () => clientRef.current?.close(), []);

  // 移动输入：仅在方向变化时发送；保持方向期间由定时器重发，断线重连/丢包后仍能继续移动
  const sendMove = (dx: number, dy: number) => {
    const cur = moveDirRef.current;
    if (Math.abs(cur.dx - dx) < 0.001 && Math.abs(cur.dy - dy) < 0.001) return;
    moveDirRef.current = { dx, dy };
    clientRef.current?.send({ type: "move", dx, dy });
  };
  sendMoveRef.current = sendMove;

  // 触屏设备检测（粗指针或无悬停且支持多点触控）：只在触屏设备显示虚拟摇杆
  useEffect(() => {
    const mq = (q: string) => typeof window.matchMedia === "function" && window.matchMedia(q).matches;
    setIsTouch(mq("(pointer: coarse)") || (mq("(hover: none)") && navigator.maxTouchPoints > 0));
  }, []);

  // 键盘移动：WASD / 方向键；输入框、弹窗打开或不可移动时不响应，窗口失焦自动停下
  const keyboardEnabled = canMove && modal === null;
  useEffect(() => {
    if (!keyboardEnabled) {
      sendMoveRef.current(0, 0);
      return;
    }
    const KEY_DIRS: Record<string, [number, number]> = {
      w: [0, -1],
      arrowup: [0, -1],
      s: [0, 1],
      arrowdown: [0, 1],
      a: [-1, 0],
      arrowleft: [-1, 0],
      d: [1, 0],
      arrowright: [1, 0],
    };
    const pressed = new Set<string>();
    const apply = () => {
      let dx = 0;
      let dy = 0;
      pressed.forEach((k) => {
        const d = KEY_DIRS[k];
        if (d) {
          dx += d[0];
          dy += d[1];
        }
      });
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        dx /= len;
        dy /= len;
      }
      sendMoveRef.current(dx, dy);
    };
    const isTyping = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el || typeof el.tagName !== "string") return false;
      const tag = el.tagName.toLowerCase();
      return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
    };
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (!(k in KEY_DIRS)) return;
      if (isTyping(e.target)) return;
      if (e.target instanceof HTMLElement && e.target.closest(".modal-mask")) return;
      if (k.startsWith("arrow")) e.preventDefault();
      pressed.add(k);
      apply();
    };
    const up = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (!(k in KEY_DIRS)) return;
      if (pressed.delete(k)) apply();
    };
    const stop = () => {
      pressed.clear();
      apply();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", stop);
      sendMoveRef.current(0, 0);
    };
  }, [keyboardEnabled]);

  // 保持方向时每 250ms 重发一次移动意图（服务端按真实时间积分，重复方向不会叠加位移）
  useEffect(() => {
    const id = window.setInterval(() => {
      const d = moveDirRef.current;
      if (!canMoveRef.current || (d.dx === 0 && d.dy === 0)) return;
      clientRef.current?.send({ type: "move", dx: d.dx, dy: d.dy });
    }, 250);
    return () => window.clearInterval(id);
  }, []);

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
    moveDirRef.current = { dx: 0, dy: 0 };
    clientRef.current?.close();
    clientRef.current = null;
    setS(null);
    setConn("closed");
    seenLogs.current = new Set();
    lastDropSeq.current = 0;
    setModal(null);
    setSelectedSlot(null);
    setSpectateDormId(null);
  }

  /* ---------------- 地图点击：选建筑位 / 拾取地面奖励 / 切换观战 ---------------- */
  function handleCellClick(x: number, y: number) {
    if (!s || s.status !== "playing") return;
    const layout = dormAtCell(x, y);
    if (!alive) {
      // 阵亡后点击任意宿舍切换观战视角
      if (layout) {
        setSpectateDormId(layout.id);
        act({ type: "spectate", dormId: layout.id });
      }
      return;
    }
    if (!myDorm || !layout || layout.id !== myDorm.id) {
      if (layout && myDorm && layout.id !== myDorm.id) pushToast("只能操作自己宿舍的建筑与奖励");
      return;
    }
    // 0) 点击自己宿舍的床：需先走到床边；上床后本关内不可再自由移动
    if (layout.bed.some((b) => b.x === x && b.y === y)) {
      if (myInBed) {
        pushToast("你已经在床上了（本关内不可自由移动，仍可建造/升级/使用道具）");
        return;
      }
      if (!nearBed) {
        pushToast("请先走到床边再上床（WASD / 方向键 / 摇杆移动）");
        return;
      }
      act({ type: "bed" });
      return;
    }
    // 1) 点击地面奖励：先走到奖励旁再拾取（服务端校验距离、额度与归属）
    const loot = myDorm.groundLoot.find((l) => l.x === x && l.y === y && !l.claimedBy);
    if (loot) {
      if (myInBed) {
        pushToast("已上床，本关内无法移动拾取，请在上床前拾取");
        return;
      }
      if ((me?.pickupsThisWave ?? 0) >= pickupLimit(s.wave)) {
        pushToast(`本关拾取额度已用完（${pickupLimit(s.wave)} 件）`);
        return;
      }
      if (
        typeof me?.x === "number" &&
        typeof me?.y === "number" &&
        Math.hypot(me.x - (loot.x + 0.5), me.y - (loot.y + 0.5)) > PICKUP_RANGE
      ) {
        pushToast("距离太远：请先走到奖励旁再点击拾取");
        return;
      }
      act({ type: "pickup-loot", lootId: loot.id });
      return;
    }
    // 2) 点击建筑位：选中/取消选中
    if (layout.slots.some((sl) => sl.x === x && sl.y === y)) {
      setSelectedSlot((prev) => (prev && prev.x === x && prev.y === y ? null : { x, y }));
      return;
    }
    setSelectedSlot(null);
  }
  clickRef.current = handleCellClick;

  if (!s) {
    return (
      <main className="shell entry-shell">
        <Header conn={conn} detail={connDetail} />
        <section className="entry-hero">
          <div className="entry-copy">
            <span className="entry-kicker"><i /> CO-OP NIGHT DEFENSE</span>
            <h2>把夜晚守到天亮</h2>
            <p>和队友住进同一间宿舍，分配资源、搭建防线，一起迎接不断进化的猛鬼。</p>
            <div className="entry-features">
              <span><b>02</b> 真人协作</span><span><b>06</b> 可选宿舍</span><span><b>∞</b> 无尽关卡</span>
            </div>
          </div>
          <div className="entry-emblem" aria-hidden="true">
            <span className="emblem-orbit orbit-one" /><span className="emblem-orbit orbit-two" /><span className="emblem-core"><span className="emblem-glyph">守</span></span>
          </div>
        </section>
        <section className="connect panel connect-card">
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
            创建双人房间（AI 伙伴补位）
          </button>
          <button className="secondary" disabled={busy} onClick={() => connect(false)}>
            加入房间
          </button>
          {lobbyError && <p className="error">{lobbyError}</p>}
          <div className="lobby-guide">
            <b>第一次玩？按这三步来</b>
            <ol>
              <li>一人点击「创建双人房间」，把生成的 5 位房间号发给队友。</li>
              <li>另一人输入房间号，点击「加入房间」。看到两位真人都在线才算会合成功。</li>
              <li>双方各自选择想住的宿舍（可选同一间），准备后由一人点击「开始守夜」。</li>
            </ol>
            <small>六间宿舍每间最多住 2 人；四名 AI 伙伴会在开局时自动入住其余空位，不会占满所有可选宿舍。</small>
          </div>
        </section>
        <footer>双人躺平：猛鬼进化 · 六宿舍守夜 · 服务端权威结算 · 不含任何付费抽奖</footer>
      </main>
    );
  }

  const selectedBuilding =
    selectedSlot && myDorm
      ? myDorm.buildings.find((b) => b.x === selectedSlot.x && b.y === selectedSlot.y)
      : undefined;
  const selectedIsOwnSlot = Boolean(
    selectedSlot && myDorm && DORM_LAYOUTS.some((l) => l.id === myDorm.id && l.slots.some((sl) => sl.x === selectedSlot.x && sl.y === selectedSlot.y)),
  );
  const pityEpicLeft = Math.max(0, 10 - s.pity.epic);
  const pityLegendaryLeft = Math.max(0, 30 - s.pity.legendary);
  const readyCount = humans.filter((p) => p.ready).length;
  const connectedCount = humans.filter((p) => p.connected).length;
  const bothReady = humans.length === 2 && humans.every((p) => p.ready);
  const boxRes = myDorm ?? { coins: 0, tech: 0, teamEnergy: 0, abyssShards: 0 };
  const ghostCount = s.ghosts.length;
  const myQuota = pickupLimit(s.wave);

  const buildAt = (kind: BuildingKind) => {
    if (!selectedSlot || !myDorm) return;
    act({ type: "build", kind, x: selectedSlot.x, y: selectedSlot.y });
    setSelectedSlot(null);
  };
  const openBox = (box: BoxKind) => act({ type: "open-box", box });
  const switchSpectate = (dormId: string) => {
    setSpectateDormId(dormId);
    act({ type: "spectate", dormId });
  };

  const buildHint = !myDorm
    ? "尚未选择宿舍"
    : !canAct
      ? alive
        ? "等待开局后即可建造"
        : "你已阵亡，无法操作；可点击其他宿舍切换观战视角。"
      : selectedSlot && selectedBuilding
        ? `已选中 (${selectedSlot.x},${selectedSlot.y})：${buildingInfo[selectedBuilding.kind].name} · Lv${selectedBuilding.level} · 耐久 ${Math.ceil(selectedBuilding.hp)}/${selectedBuilding.maxHp}；可升级或拆除`
        : selectedSlot && selectedIsOwnSlot
          ? `已选中空位 (${selectedSlot.x},${selectedSlot.y})，点击下方建筑按钮在此建造`
          : "先点击地图上自己宿舍的空心圆选择空位，再点击下方建筑按钮建造";

  return (
    <main className="shell match-shell">
      <Header conn={conn} detail={connDetail} onLeave={leave} room={s.roomId} />

      {s.status === "lobby" ? (
        <section className="panel lobby-panel lobby-screen">
          <div className="game-title lobby-title">
            <div>
              <h2>选择宿舍 · 房间 #{s.roomId}</h2>
              <span>六间宿舍每间最多 2 人；两名真人可以选择同一间。AI 伙伴将在开局时自动入住空位。</span>
            </div>
            <span className="tag lobby">等待开局</span>
          </div>
          <div className="dorm-grid">
            {s.dorms.map((d) => {
              const occupants = s.players.filter((p) => p.dormId === d.id);
              const mine = me?.dormId === d.id;
              const full = occupants.length >= 2 && !mine;
              return (
                <div key={d.id} className={`dorm-card ${mine ? "mine" : ""}`}>
                  <div className="dorm-head">
                    <b>{d.name}</b>
                    {mine && <span className="tag playing">我的宿舍</span>}
                  </div>
                  <small>{occupants.length === 0 ? "空置" : occupants.map((p) => p.name).join("、")}</small>
                  <button
                    className={mine ? "" : "secondary"}
                    disabled={mine || full}
                    onClick={() => act({ type: "choose-dorm", dormId: d.id })}
                  >
                    {mine ? "已选择" : full ? "已满" : "选择此宿舍"}
                  </button>
                </div>
              );
            })}
          </div>
          <div className="players">
            {s.players.map((p) => (
              <span key={p.id} className={p.connected ? "p-on" : "p-off"}>
                ● {p.name} · {p.connected ? "在线" : "掉线"} · {p.ready ? "已准备" : "未准备"} ·{" "}
                {s.dorms.find((d) => d.id === p.dormId)?.name ?? "未选宿舍"}
              </span>
            ))}
          </div>
          <div className="actions">
            <button onClick={() => act({ type: "ready" })}>准备 / 取消准备</button>
            <button
              disabled={!bothReady}
              title={bothReady ? "双方已准备，可以开始" : "需要两位真人都加入并准备"}
              onClick={() => act({ type: "start" })}
            >
              {bothReady ? "开始守夜" : `等待准备 ${readyCount}/2`}
            </button>
            <p className="ready-help">
              当前在线 {connectedCount}/2 · 已准备 {readyCount}/2。
              {humans.length < 2
                ? "还差一位队友加入；请把房间号分享给对方。"
                : readyCount < 2
                  ? "请双方都点击「准备 / 取消准备」，开始按钮随后自动解锁。"
                  : "双方已就绪，可以开始守夜！"}
            </p>
          </div>
          <div className="how-to-play">
            <b>六宿舍守夜怎么玩？</b>
            <ol>
              <li>六间宿舍各自拥有独立的金币、科技、房门、床铺与建筑；同宿舍的两个人共享全部资源。</li>
              <li>大厅里可以自由选择宿舍（每间最多 2 人），开局后宿舍锁定、不能换房。</li>
              <li>每关会有多只猛鬼从上方走廊入侵并随机选择宿舍；它们会改变目标、拆墙、撞门、啃床，还会逐个击倒角色。</li>
              <li>房门未破前猛鬼只能停在门口撞门，无法进入宿舍；房门被撞破后猛鬼会闯入啃咬床铺。房门与床铺都可以用金币升级。</li>
              <li>开局后先点地图上的空心圆选择建筑位，再点下方建筑按钮建造；走到地面奖励旁再点击奖励标记拾取。</li>
              <li>床铺被摧毁或宿舍全员阵亡，该宿舍失守；所有真人阵亡后整局结束并记录最高关卡。</li>
            </ol>
            <small>每关结束（击退全部猛鬼）后，所有宿舍的局内资源、建筑、床铺与房门等级、背包重置，所有角色恢复状态，并发放击退奖励。</small>
          </div>
        </section>
      ) : (
        <>
          <section className="hud resource-hud">
            <div>
              <small>当前视角</small>
              <b>
                {viewDorm?.name}
                {myDorm && viewDorm?.id === myDorm.id ? " · 你的宿舍" : ""}
              </b>
            </div>
            <div>
              <small>金币（宿舍共享）</small>
              <b>◈ {viewDorm?.coins ?? 0}</b>
            </div>
            <div>
              <small>科技点</small>
              <b>✦ {viewDorm?.tech ?? 0}</b>
            </div>
            <div>
              <small>团队能量</small>
              <b>⚡ {viewDorm?.teamEnergy ?? 0}</b>
            </div>
            <div>
              <small>深渊碎片</small>
              <b>☠ {viewDorm?.abyssShards ?? 0}</b>
            </div>
            <div>
              <small>房门</small>
              <b>
                {viewDorm && viewDorm.doorHp <= 0
                  ? `已破 · Lv${viewDorm.doorLevel ?? 1}`
                  : `${Math.ceil(viewDorm?.doorHp ?? 0)}/${viewDorm?.doorMaxHp ?? 0} · Lv${viewDorm?.doorLevel ?? 1}`}
              </b>
            </div>
            <div>
              <small>床铺</small>
              <b>
                {Math.ceil(viewDorm?.bedHp ?? 0)}/{viewDorm?.bedMaxHp ?? 0} · Lv{viewDorm?.bedLevel ?? 1}
              </b>
            </div>
            <div>
              <small>关卡（无尽）</small>
              <b>
                第 {s.wave} 关 · 最高 {s.highestWave} 关
              </b>
            </div>
          </section>

          {!alive && s.status === "playing" && (
            <section className="panel spectator-banner">
              <div>
                <b>你已阵亡 · 正在观战 {viewDorm?.name}</b>
                <small>
                  {myDorm && myDorm.status === "active"
                    ? "同宿舍队友仍在守夜；也可以切换查看其他仍在进行的宿舍。"
                    : "本宿舍已失守；可以切换查看其他仍在进行的宿舍。"}
                </small>
              </div>
              <div className="actions">
                {s.dorms
                  .filter((d) => d.status === "active")
                  .map((d) => (
                    <button
                      key={d.id}
                      className={d.id === viewDormId ? "" : "secondary"}
                      onClick={() => switchSpectate(d.id)}
                    >
                      观战 {d.name}
                    </button>
                  ))}
              </div>
            </section>
          )}

          <section className="game-panel panel game-stage">
            <div className="game-title">
              <div>
                <h2>
                  {viewDorm?.name} · 房间 #{s.roomId}
                </h2>
                <span>
                  同宿舍共享资源 · 建筑位 {viewDorm?.buildings.length ?? 0}/{MAX_BUILDINGS} · 本宿舍被{" "}
                  {s.ghosts.filter((g) => g.targetDormId === viewDormId && g.hp > 0).length} 只猛鬼锁定
                </span>
              </div>
              <span className={`tag ${s.status}`}>
                {s.status === "playing"
                  ? s.interLeft > 0
                    ? `下一关 ${s.interLeft}s`
                    : !alive
                      ? "观战中"
                      : "守夜中"
                  : s.status === "ended"
                    ? "守夜结束"
                    : "等待开局"}
              </span>
            </div>
            <div className="canvas" ref={mountRef} />
            {s.status === "playing" && alive && myDorm && (
              <div className={`move-bar ${myInBed ? "locked" : ""}`}>
                {myInBed ? (
                  <span className="bed-lock">
                    已上床 · 本关内不可自由移动，仍可用下方界面建造 / 升级 / 使用道具（过关后恢复自由移动）
                  </span>
                ) : (
                  <>
                    {isTouch && <Joystick onMove={sendMove} />}
                    <div className="move-text">
                      <span className="move-hint">
                        {isTouch
                          ? "拖动左侧摇杆自由移动；走到床边后点右侧「上床休息」或直接点击床铺；走到奖励旁再点击奖励拾取"
                          : "WASD / 方向键自由移动；走到床边后点右侧「上床休息」或直接点击床铺；走到奖励旁再点击奖励拾取"}
                      </span>
                      <button
                        className="bed-btn"
                        disabled={!canAct || !nearBed}
                        title={
                          nearBed
                            ? "上床后本关内不可自由移动，仍可建造/升级/使用道具"
                            : "请先走到床边（床铺所在的两格）再上床"
                        }
                        onClick={() => act({ type: "bed" })}
                      >
                        {nearBed ? "上床休息（已到床边）" : "上床休息（请先走到床边）"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
            <div className="stage-hint">
              <span>
                第 {s.wave} 关 · 难度 <b>{difficultyLabel(s.wave)}</b>
              </span>
              <span>
                猛鬼 <b>{ghostCount}</b> 只{s.interLeft > 0 ? `（下一关 ${s.interLeft}s 后来袭）` : ""}
              </span>
              <span>击退全部猛鬼：每间宿舍团队能量 +1、深渊碎片 +1，并重置局内资源</span>
            </div>
            {canAct && selectedSlot && (
              <div className="sel-bar">
                <span>
                  {selectedBuilding
                    ? `已选中 (${selectedSlot.x},${selectedSlot.y})：${buildingInfo[selectedBuilding.kind].name} Lv${selectedBuilding.level} · 耐久 ${Math.ceil(selectedBuilding.hp)}/${selectedBuilding.maxHp} · 可在下方升级或拆除`
                    : `已选中空位 (${selectedSlot.x},${selectedSlot.y}) · 请在下方「建造与升级」选择要建造的建筑`}
                </span>
                <button className="secondary small" onClick={() => setSelectedSlot(null)}>
                  取消选择
                </button>
              </div>
            )}
            <p className="map-hint">
              {alive
                ? myInBed
                  ? "你已上床：本关内不可自由移动，可继续点击空位建造/升级建筑、使用道具；过关后恢复自由移动。"
                  : "WASD / 方向键（手机用操作栏摇杆）自由移动；走到奖励旁再点击奖励标记拾取；走到床边后点击床铺或「上床休息」按钮（上床后本关内不可自由移动）；点击自己宿舍（金色边框）的空心圆选择建筑位后建造，点击已有建筑可升级或拆除。"
                : "你已阵亡，点击地图上任意宿舍（或下方总览卡片）可切换观战视角。"}
            </p>

            <section className="ground-loot panel">
              <div className="game-title">
                <h3>地面奖励 · {viewDorm?.name}</h3>
                <small>
                  每人每关最多拾取 {myQuota} 件（每 3 关 +1），先到先得；先走到奖励旁再点击地图上的奖励标记拾取，AI 伙伴也会竞争。
                </small>
              </div>
              <div className="loot-legend">
                {QUALITY_ORDER.map((q) => (
                  <span key={q} style={{ color: lootQualityCss[q] }}>
                    ◆ {lootQualityNames[q]}
                  </span>
                ))}
                <span>本宿舍剩余 {viewDorm?.groundLoot.filter((l) => !l.claimedBy).length ?? 0} 件</span>
                {myDorm && viewDorm?.id === myDorm.id && (
                  <span className={canAct ? "quota" : "quota spent"}>
                    你的额度 {me?.pickupsThisWave ?? 0}/{myQuota}
                  </span>
                )}
              </div>
              <div className="loot-list">
                {viewDorm?.groundLoot.map((l) => {
                  const claimer = l.claimedBy ? s.players.find((p) => p.id === l.claimedBy) : null;
                  return (
                    <span
                      key={l.id}
                      className={`loot-chip ${claimer ? "claimed" : ""}`}
                      style={{ borderColor: lootQualityCss[l.quality], color: claimer ? undefined : lootQualityCss[l.quality] }}
                    >
                      ◆ {lootQualityNames[l.quality]}·{lootKindNames[l.kind]}
                      {l.kind === "tower" ? ` Lv${l.amount}` : l.kind === "item" ? "" : ` +${l.amount}`} · ({l.x},{l.y}) ·{" "}
                      {claimer ? `已被 ${claimer.name} 拾取` : "未领取"}
                    </span>
                  );
                })}
                {viewDorm && viewDorm.groundLoot.length === 0 && <small>本宿舍本关没有可拾取的地面奖励。</small>}
              </div>
            </section>

            <div className="players">
              {s.players.map((p) => {
                const dorm = s.dorms.find((d) => d.id === p.dormId);
                const cls = !p.alive ? "p-dead" : p.connected || p.isAI ? "p-on" : "p-off";
                return (
                  <span key={p.id} className={cls}>
                    ● {p.name} · {dorm ? dorm.name : "未选宿舍"} · {p.isAI ? "AI 伙伴" : p.connected ? "在线" : "掉线"} ·{" "}
                    {p.alive ? (p.inBed ? "已上床" : p.ready ? "已准备" : "未准备") : "阵亡"}
                  </span>
                );
              })}
            </div>

            {s.status === "ended" && (
              <div className="result-banner">
                <h2>守夜结束 · 最高到达第 {s.highestWave} 关</h2>
                <p>所有真人玩家均已阵亡（止步第 {s.wave} 关）。</p>
                <button onClick={() => act({ type: "restart" })}>再来一局（保留图鉴与保底）</button>
              </div>
            )}
          </section>
        </>
      )}

      {s.status !== "lobby" && (
        <>
          <aside className="side-column">
          <section className="columns action-columns">
            <div className="panel build-panel">
              <h2>建造与升级 · {myDorm ? myDorm.name : "未选宿舍"}</h2>
              <p className="muted">{buildHint}</p>
              <div className="actions">
                <button
                  disabled={!canAct || !myDorm || myDorm.doorHp <= 0 || myDorm.coins < doorUpgradeCost(myDorm.doorLevel)}
                  title={
                    myDorm && myDorm.doorHp <= 0
                      ? "房门已被撞破，本关无法升级；下关重置后恢复"
                      : myDorm
                        ? `升级房门：耐久上限 +${DOOR_UPGRADE_HP} 并回满耐久，需 ${doorUpgradeCost(myDorm.doorLevel)} 金币；房门未破前猛鬼无法进入宿舍`
                        : ""
                  }
                  onClick={() => act({ type: "upgrade-door" })}
                >
                  {myDorm && myDorm.doorHp <= 0
                    ? `房门已破 · Lv${myDorm.doorLevel}`
                    : `升级房门 Lv${myDorm?.doorLevel ?? 1} · ${doorUpgradeCost(myDorm?.doorLevel ?? 1)} 金币`}
                </button>
                <button
                  disabled={!canAct || !myDorm || myDorm.coins < bedUpgradeCost(myDorm.bedLevel)}
                  title={myDorm ? `升级床铺：+150 床耐久，需 ${bedUpgradeCost(myDorm.bedLevel)} 金币` : ""}
                  onClick={() => act({ type: "upgrade-bed" })}
                >
                  升级双人床 Lv{myDorm?.bedLevel ?? 1} · {bedUpgradeCost(myDorm?.bedLevel ?? 1)} 金币
                </button>
                {(Object.keys(buildingInfo) as BuildingKind[]).map((k) => {
                  const needSlot = !selectedSlot || Boolean(selectedBuilding);
                  const disabled =
                    !canAct ||
                    needSlot ||
                    !myDorm ||
                    myDorm.coins < buildingInfo[k].cost ||
                    myDorm.buildings.length >= MAX_BUILDINGS;
                  return (
                    <button
                      className={`secondary build-option build-option-${k}`}
                      key={k}
                      disabled={disabled}
                      title={needSlot ? "请先在地图上点击一个空建筑位" : buildingInfo[k].desc}
                      onClick={() => buildAt(k)}
                    >
                      {buildingInfo[k].name} · {buildingInfo[k].cost}
                    </button>
                  );
                })}
                {selectedBuilding && canAct && myDorm && (
                  <button
                    className="upgrade-building"
                    disabled={
                      selectedBuilding.level >= MAX_BUILDING_LEVEL ||
                      myDorm.coins < buildingUpgradeCost(selectedBuilding.kind, selectedBuilding.level)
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
                {selectedBuilding && canAct && (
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

            <div className="panel economy-panel">
              <div className="game-title">
                <h2>梦境盲盒 · {myDorm ? myDorm.name : "未选宿舍"}</h2>
                <div className="actions">
                  <button disabled={!canAct} onClick={() => setModal("shop")}>
                    开盒
                  </button>
                  <button className="secondary" disabled={!myDorm} onClick={() => setModal("bag")}>
                    背包 {myDorm && myDorm.inventory.length > 0 ? `(${myDorm.inventory.length})` : ""}
                  </button>
                  <button className="secondary" onClick={() => setModal("book")}>
                    图鉴 {Object.keys(s.collection).length > 0 ? `(${Object.keys(s.collection).length})` : ""}
                  </button>
                </div>
              </div>
              <p className="muted">
                仅消耗当前宿舍共享资源，掉落由服务器可控随机数结算，不接入任何真实付费。已开盒 {s.boxesOpened} 次。
              </p>
              <div className="inventory">
                {(!myDorm || myDorm.inventory.length === 0) && <small>本宿舍背包为空，去开个盲盒吧。</small>}
                {myDorm?.inventory.map((x) => (
                  <button
                    key={x.id}
                    className="loot"
                    style={{ borderColor: rarityColor[x.rarity] }}
                    disabled={!canAct}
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

          <section className="panel ghost threat-panel">
            <div className="game-title">
              <h2>猛鬼情报（服务端 AI 控制）</h2>
              <span className="tag">
                {s.interLeft > 0 ? `下一关 ${s.interLeft} 秒后来袭` : `猛鬼 ${ghostCount} 只`}
              </span>
            </div>
            {s.ghosts.length === 0 ? (
              <p>
                {s.status === "playing"
                  ? s.interLeft > 0
                    ? `本关猛鬼已全部被击退，下一关 ${s.interLeft} 秒后来袭`
                    : "等待猛鬼现身"
                  : "对局已结束"}
              </p>
            ) : (
              <div className="ghost-list">
                {s.ghosts.map((g) => (
                  <div key={g.id} className="ghost-row">
                    <b style={{ color: pathHex(g.path) }}>
                      {pathNames[g.path]}猛鬼 · Lv{g.level}
                    </b>
                    <span>目标 {s.dorms.find((d) => d.id === g.targetDormId)?.name ?? "?"}</span>
                    <span>
                      生命 {Math.ceil(g.hp)}/{g.maxHp}
                    </span>
                    <span>攻击 {g.attack}</span>
                    <span>怒气 {Math.round(g.rage)}%</span>
                    <span>进化 {g.evolution}</span>
                    {g.stun > 0 && <em>冻结 {g.stun}s</em>}
                    {g.boost > 0 && <em>狂怒 {g.boost}s</em>}
                    <span className="hpbar">
                      <i style={{ width: `${Math.max(0, Math.min(100, (g.hp / g.maxHp) * 100))}%` }} />
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="panel dorm-overview">
            <div className="game-title">
              <h2>六宿舍总览</h2>
              <small>金色边框为当前视角；阵亡后可点击任意宿舍切换观战</small>
            </div>
            <div className="dorm-grid">
              {s.dorms.map((d) => {
                const occupants = s.players.filter((p) => p.dormId === d.id);
                const targeting = s.ghosts.filter((g) => g.targetDormId === d.id && g.hp > 0).length;
                const activeView = d.id === viewDormId;
                const clickable = s.status !== "playing" || !alive;
                return (
                  <div
                    key={d.id}
                    className={`dorm-card ${activeView ? "active" : ""} ${d.status === "failed" ? "failed" : ""} ${clickable ? "clickable" : ""}`}
                    role={clickable ? "button" : undefined}
                    tabIndex={clickable ? 0 : undefined}
                    aria-pressed={clickable ? activeView : undefined}
                    onKeyDown={(e) => {
                      if (clickable && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        switchSpectate(d.id);
                      }
                    }}
                    onClick={() => {
                      if (clickable) switchSpectate(d.id);
                    }}
                  >
                    <div className="dorm-head">
                      <b>{d.name}</b>
                      <span className={`tag ${d.status === "failed" ? "failed" : targeting > 0 ? "playing" : "ok"}`}>
                        {d.status === "failed" ? "失守" : targeting > 0 ? `被 ${targeting} 鬼攻击` : "安全"}
                      </span>
                    </div>
                    <small>
                      入住：
                      {occupants.length === 0
                        ? "空置"
                        : occupants
                            .map(
                              (p) =>
                                `${p.name}${p.isAI ? "(AI)" : ""}${p.alive ? (p.inBed ? "(已上床)" : "") : "(阵亡)"}`,
                            )
                            .join("、")}
                    </small>
                    <small>
                      金币 {d.coins} · 科技 {d.tech} · 建筑 {d.buildings.length}/{MAX_BUILDINGS}
                    </small>
                    <div className="mini-bars">
                      <span>
                        门 Lv{d.doorLevel} {Math.ceil(d.doorHp)}/{d.doorMaxHp}
                        {d.doorHp <= 0 ? " · 已破" : ""}
                      </span>
                      <span>
                        床 {Math.ceil(d.bedHp)}/{d.bedMaxHp} · Lv{d.bedLevel}
                      </span>
                    </div>
                    <div className="bar-pair">
                      <div className="bar" title="房门耐久">
                        <i
                          style={{
                            width: `${Math.max(0, Math.min(100, (d.doorHp / d.doorMaxHp) * 100))}%`,
                            background: barColor(d.doorHp / d.doorMaxHp),
                          }}
                        />
                      </div>
                      <div className="bar" title="床铺耐久">
                        <i
                          style={{
                            width: `${Math.max(0, Math.min(100, (d.bedHp / d.bedMaxHp) * 100))}%`,
                            background: barColor(d.bedHp / d.bedMaxHp),
                          }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
          </aside>

          <section className="panel event-panel">
            <div className="game-title">
              <h2>守夜记录</h2>
            </div>
            <div className="logs">
              {s.log.slice(0, 8).map((x, i) => (
                <p key={i}>{x}</p>
              ))}
            </div>
          </section>
        </>
      )}

      {modal === "shop" && (
        <Modal title={`梦境盲盒商店 · ${myDorm?.name ?? ""}`} onClose={() => setModal(null)}>
          <p className="muted">概率公示（普通/优秀/稀有/史诗/传说），史诗第 10 抽、传说第 30 抽必得保底。消耗当前宿舍共享资源。</p>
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
            const afford =
              boxRes.coins >= info.coins &&
              boxRes.tech >= info.tech &&
              boxRes.teamEnergy >= info.energy &&
              boxRes.abyssShards >= info.shards;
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
                <button
                  disabled={!canAct || !afford}
                  title={!canAct ? "当前无法操作" : afford ? "开盒" : "资源不足"}
                  onClick={() => openBox(b)}
                >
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
            ；图鉴与保底跨关、跨局保留。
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
        <Modal title={`道具背包 · ${myDorm?.name ?? ""}`} onClose={() => setModal(null)}>
          {(!myDorm || myDorm.inventory.length === 0) && <p className="muted">本宿舍背包空空如也。</p>}
          {myDorm?.inventory.map((x) => (
            <div className="box-row" key={x.id}>
              <div>
                <b style={{ color: rarityColor[x.rarity] }}>{x.name}</b>
                <small>{x.description}</small>
              </div>
              <button
                disabled={!canAct}
                onClick={() => act({ type: "use-item", itemId: x.id })}
                title={canAct ? "使用" : "当前无法使用"}
              >
                使用
              </button>
            </div>
          ))}
        </Modal>
      )}

      {drop && (
        <div className="drop-overlay" role="status" aria-live="polite" onClick={() => setDrop(null)}>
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
              {drop.drops.length > 1 && <em>同宿舍共享</em>}
            </div>
          ))}
        </div>
      )}

      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.text}
          </div>
        ))}
      </div>

      <footer>服务端权威结算 · 六宿舍 · 多鬼 · 双真人 + 四 AI · Cloudflare Workers + Durable Objects · 不含真实付费</footer>
    </main>
  );
}

function Header({
  conn,
  detail,
  onLeave,
  room,
}: {
  conn: ConnState;
  detail?: string;
  onLeave?: () => void;
  room?: string;
}) {
  return (
    <header>
      <div>
        <div className="eyebrow">CO-OP SURVIVAL · PIXEL DEFENSE</div>
        <h1>
          双人躺平 <span>· 猛鬼进化</span>
        </h1>
        <p>同床共建，双人守夜；六间宿舍，各自为战。</p>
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
    <div className="modal-mask" onClick={onClose} role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 id="modal-title">{title}</h2>
          <button className="secondary small" onClick={onClose}>
            关闭
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** 触屏虚拟摇杆：输出归一化方向 [-1,1]，拖动超过阈值才移动，松手/取消自动归零 */
function Joystick({ onMove }: { onMove: (dx: number, dy: number) => void }) {
  const baseRef = useRef<HTMLDivElement>(null);
  const activeId = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const FULL = 44; // 达到满速的拖动半径（px）
  const KNOB_MAX = 32; // 摇杆帽最大偏移（px），保证不超出底座
  const DEAD = 0.18; // 死区

  const update = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let dx = (clientX - (r.left + r.width / 2)) / FULL;
    let dy = (clientY - (r.top + r.height / 2)) / FULL;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    setKnob({ x: dx * KNOB_MAX, y: dy * KNOB_MAX });
    const mag = Math.hypot(dx, dy);
    if (mag < DEAD) onMove(0, 0);
    else onMove(dx, dy);
  };
  const end = (pointerId: number) => {
    if (activeId.current !== pointerId) return;
    activeId.current = null;
    setKnob({ x: 0, y: 0 });
    onMove(0, 0);
  };

  useEffect(() => {
    return () => onMove(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="joystick-wrap" aria-label="移动摇杆">
      <div
        ref={baseRef}
        className="joystick"
        onPointerDown={(e) => {
          activeId.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* 某些浏览器不支持捕获 */
          }
          e.preventDefault();
          update(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (activeId.current === e.pointerId) update(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => end(e.pointerId)}
        onPointerCancel={(e) => end(e.pointerId)}
        onLostPointerCapture={(e) => end(e.pointerId)}
      >
        <div className="joystick-knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
      </div>
    </div>
  );
}
