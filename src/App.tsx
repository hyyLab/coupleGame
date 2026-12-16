import { useEffect, useRef, useState } from "react";
import Phaser from "phaser";
import { GameScene } from "./game/GameScene";
import { RoomClient, fetchRoomInfo, type ConnState } from "./game/client";
import {
  BED_REACH,
  BUILDING_PERKS,
  DOOR_BUFF_LEVEL,
  DOOR_UPGRADE_HP,
  MAX_BUILDINGS,
  MAX_BUILDING_LEVEL,
  PICKUP_RANGE,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  bedIncomePerSecond,
  bedUpgradeCost,
  boxInfo,
  buildingInfo,
  buildingStatLines,
  buildingTechCost,
  buildingUpgradeCost,
  doorBuffText,
  doorDefenseMult,
  doorUpgradeCost,
  dupeCoins,
  LOOT_POOL,
  lootQualityCss,
  mapView,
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

/** 地图选中目标：空/已有建筑格（可带其他宿舍 id，仅限已无人存活的宿舍）、自己宿舍的房门或双人床 */
type Selection =
  | { kind: "slot"; x: number; y: number; dormId?: string }
  | { kind: "door" }
  | { kind: "bed" };

/** 建造费用文案：金币 +（矿石机的）闪电 +（激光炮的）科技 */
function buildCostText(kind: BuildingKind): string {
  const info = buildingInfo[kind];
  const parts: string[] = [];
  if (info.cost > 0) parts.push(`${info.cost} 金币`);
  if (info.lightningCost) parts.push(`${info.lightningCost} 闪电`);
  if (info.techCost) parts.push(`${info.techCost} 科技`);
  return parts.join(" + ") || "免费";
}

/** 建筑升级费用文案 */
function upgradeCostText(kind: BuildingKind, level: number): string {
  const parts = [`${buildingUpgradeCost(kind, level)} 金币`];
  const tech = buildingTechCost(kind, level);
  if (tech > 0) parts.push(`${tech} 科技`);
  return parts.join(" + ");
}

/** 拆除返还文案（与服务端一致：金币与闪电各返还一半，向下取整） */
function sellRefundText(kind: BuildingKind): string {
  const info = buildingInfo[kind];
  const parts: string[] = [];
  const coins = Math.floor(info.cost * 0.5);
  if (coins > 0) parts.push(`${coins} 金币`);
  const lightning = Math.floor((info.lightningCost ?? 0) * 0.5);
  if (lightning > 0) parts.push(`${lightning} 闪电`);
  return parts.join(" + ") || "0";
}

/** 建筑属性对比：当前等级 → 下一级（满级只显示当前） */
function statCompare(kind: BuildingKind, level: number): { label: string; cur: string; next?: string }[] {
  const cur = buildingStatLines(kind, level);
  const next = level < MAX_BUILDING_LEVEL ? buildingStatLines(kind, level + 1) : [];
  return cur.map((line) => ({
    label: line.label,
    cur: line.value,
    next: next.find((n) => n.label === line.label && n.value !== line.value)?.value,
  }));
}

/** 下一个尚未解锁的里程碑特效 */
function nextPerk(kind: BuildingKind, level: number): { level: number; text: string } | null {
  const perks = BUILDING_PERKS[kind];
  if (!perks) return null;
  const next = Object.keys(perks)
    .map(Number)
    .filter((lv) => lv > level)
    .sort((a, b) => a - b)[0];
  return next ? { level: next, text: perks[next] } : null;
}

function isNarrowViewport(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 760px)").matches
  );
}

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
  const [selection, setSelection] = useState<Selection | null>(null);
  /** 建造按钮悬停时的射程预览（只影响地图上的射程圈） */
  const [previewKind, setPreviewKind] = useState<BuildingKind | null>(null);
  const [spectateDormId, setSpectateDormId] = useState<string | null>(null);
  const [modal, setModal] = useState<null | "shop" | "bag" | "book">(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [drop, setDrop] = useState<{ seq: number; drops: Loot[] } | null>(null);
  const [isTouch, setIsTouch] = useState(false);
  const [narrow, setNarrow] = useState(isNarrowViewport);
  const [folded, setFolded] = useState<Record<"threat" | "overview" | "logs", boolean>>(() => {
    const n = isNarrowViewport();
    return { threat: n, overview: n, logs: n };
  });

  const pushToast = (text: string) => {
    const id = ++toastSeq.current;
    // 窄屏最多同时叠 2 条提示，避免遮挡下方操作区
    const max = isNarrowViewport() ? 2 : 4;
    setToasts((list) => [...list.slice(-(max - 1)), { id, text }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 3600);
  };

  // 渲染倍率：让画布后备像素 ≥ 容器 CSS 宽 × 设备像素比（向上取整到 0.05，限制在 1~2.5，兼顾清晰度与移动端性能）
  const readScale = (el?: HTMLElement | null) => {
    const cssW = el?.clientWidth || Math.min(Math.max(window.innerWidth - 32, 320), 960);
    const want = (cssW * (window.devicePixelRatio || 1)) / VIEW_WIDTH;
    return Math.min(2.5, Math.max(1, Math.ceil(want * 20) / 20));
  };
  const [renderScale, setRenderScale] = useState(() => readScale(null));
  useEffect(() => {
    const onResize = () => {
      setRenderScale(readScale(mountRef.current));
      const n = isNarrowViewport();
      setNarrow(n);
      if (!n) setFolded({ threat: false, overview: false, logs: false });
    };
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
      // Phaser 3 没有 resolution 配置项：用 视口逻辑尺寸×渲染倍率 作为画布后备分辨率，场景内相机 zoom=渲染倍率 还原世界坐标
      width: VIEW_WIDTH * renderScale,
      height: VIEW_HEIGHT * renderScale,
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
  /** 本关地图：六间固定宿舍 + 本关随机生成的扩建房间 */
  const view = mapView(s?.extraRooms);
  const me = humans.find((p) => p.token === myToken) ?? humans[0];
  const myDorm: DormState | undefined = s && me?.dormId ? s.dorms.find((d) => d.id === me.dormId) : undefined;
  const alive = Boolean(me?.alive);
  const inPickPhase = Boolean(s && s.status === "playing" && (s.pickLeft ?? 0) > 0);
  const canAct = Boolean(s && s.status === "playing" && alive && myDorm?.status === "active");
  /** 是否已上床：上床后本关内不可自由移动（仍可建造/升级/使用道具），过关后恢复 */
  const myInBed = Boolean(me?.inBed);
  /** 建造/升级/拆除需要已上床：上床前触控只负责移动，上床后才能点选房间内的格子 */
  const canBuild = canAct && myInBed;
  /** 可移动：存活且未上床；开局选房阶段（走廊、未入住）也可自由移动 */
  const canMove = Boolean(
    s && s.status === "playing" && alive && !myInBed && (!myDorm || myDorm.status === "active"),
  );
  canMoveRef.current = canMove;
  /** 是否已走到自己宿舍的床边（与床格中心距离 ≤ BED_REACH） */
  const nearBed = Boolean(
    me &&
      myDorm &&
      typeof me.x === "number" &&
      typeof me.y === "number" &&
      (view.find(myDorm.id)?.bed ?? []).some(
        (b) => Math.hypot((me.x as number) - (b.x + 0.5), (me.y as number) - (b.y + 0.5)) <= BED_REACH,
      ),
  );
  let viewDormId = "";
  if (s) {
    if (s.status === "playing" && alive) {
      // 存活时视角跟随自己：尚未入住宿舍时处于走廊（无宿舍视角高亮）
      viewDormId = myDorm?.id ?? "";
    } else {
      const chosen = spectateDormId ? s.dorms.find((d) => d.id === spectateDormId) : undefined;
      if (chosen) viewDormId = chosen.id;
      else if (myDorm && myDorm.status === "active") viewDormId = myDorm.id;
      else viewDormId = (s.dorms.find((d) => d.status === "active") ?? myDorm ?? s.dorms[0]).id;
    }
  }
  const viewDorm: DormState | undefined = s && viewDormId ? (s.dorms.find((d) => d.id === viewDormId) ?? undefined) : undefined;

  // 状态同步到场景；新日志转提示；新掉落转开盒动画
  useEffect(() => {
    if (!s) return;
    const scene = sceneRef.current;
    if (scene) {
      scene.selfId = me?.id;
      scene.setState(s, viewDormId, selection ? { ...selection, preview: previewKind } : null);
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
  }, [s, viewDormId, selection, previewKind, renderScale]);

  // 选中目标变化时清空射程预览
  useEffect(() => {
    setPreviewKind(null);
  }, [selection]);

  // 切换视角时清空选中目标
  useEffect(() => {
    setSelection(null);
  }, [viewDormId]);

  // 点选房门 / 双人床 / 建筑位后，把上下文操作面板滚入可视区域（避免面板落在首屏下方看不到）
  const contextRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selection) return;
    const el = contextRef.current;
    if (!el) return;
    const id = requestAnimationFrame(() => el.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(id);
  }, [selection]);

  useEffect(() => () => clientRef.current?.close(), []);

  // 移动输入：仅在方向变化时发送；保持方向期间由定时器重发，断线重连/丢包后仍能继续移动
  const sendMove = (dx: number, dy: number) => {
    const cur = moveDirRef.current;
    if (Math.abs(cur.dx - dx) < 0.001 && Math.abs(cur.dy - dy) < 0.001) return;
    moveDirRef.current = { dx, dy };
    clientRef.current?.send({ type: "move", dx, dy });
  };
  sendMoveRef.current = sendMove;

  // 触屏设备检测（粗指针 / 无悬停 / 支持多点触控 / 支持触摸事件）：仅用于切换操作提示文案；
  // 手机端与电脑端都用点击地图移动（电脑额外支持 WASD / 方向键）
  useEffect(() => {
    const mq = (q: string) => typeof window.matchMedia === "function" && window.matchMedia(q).matches;
    const touchCapable =
      mq("(pointer: coarse)") ||
      mq("(hover: none)") ||
      (typeof navigator !== "undefined" && navigator.maxTouchPoints > 0) ||
      "ontouchstart" in window;
    setIsTouch(touchCapable);
    const enable = () => setIsTouch(true);
    window.addEventListener("touchstart", enable, { passive: true, once: true });
    return () => window.removeEventListener("touchstart", enable);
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
      if (!create) {
        // 加入前先查房间：从未创建过的房间号（roomId 仍是占位 ROOM）直接提示，避免两人各进各的空房间
        const info = await fetchRoomInfo(id);
        if (info && info.roomId === "ROOM") {
          throw new Error(`房间 #${id} 不存在：请核对房主分享的 5 位房间号，或由其中一人先点击「创建双人房间」`);
        }
      }
      const c = new RoomClient();
      clientRef.current = c;
      c.subscribe((st) => setS(st));
      c.onStatus((st, detail) => {
        setConn(st);
        setConnDetail(detail ?? "");
      });
      try {
        const first = await c.connect(id, name.trim() || "玩家", pushToast);
        setS(first);
      } catch (e) {
        c.close();
        clientRef.current = null;
        // 握手被拒时浏览器读不到 409 正文，这里补查一次房间概要给出明确原因
        const info = await fetchRoomInfo(id);
        const humans = info?.players.filter((p) => !p.isAI) ?? [];
        if (humans.length >= 2) {
          throw new Error(`房间 #${id} 已满：已有两位真人玩家（若有人刚关闭页面，约 1 分钟后席位才会释放；也可以让房主新建一个房间）`);
        }
        throw e;
      }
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
    setSelection(null);
    setSpectateDormId(null);
  }

  /* ---------------- 地图点击：上床前=点击移动/点击奖励拾取；上床后=选中房门·床·地板格 / 拆失守宿舍建筑 / 阵亡切换观战 ---------------- */
  function handleCellClick(x: number, y: number) {
    if (!s || s.status !== "playing") return;
    const layout = view.dormAt(x, y);
    if (!alive) {
      // 阵亡后点击任意宿舍切换观战视角
      if (layout) switchSpectate(layout.id);
      return;
    }
    // 上床前：点击地图任意位置即移动（手机触屏与桌面通用）；点击奖励时，走到旁边后再次点击即拾取（不会自动拾取）
    if (!myInBed) {
      setSelection(null);
      if (!me) return;
      const loot = (s.groundLoot ?? []).find((l) => !l.claimedBy && l.x === x && l.y === y);
      if (loot) {
        const near =
          typeof me.x === "number" &&
          typeof me.y === "number" &&
          Math.hypot(me.x - (loot.x + 0.5), me.y - (loot.y + 0.5)) <= PICKUP_RANGE;
        if (near) {
          act({ type: "pickup-loot", lootId: loot.id });
          return;
        }
        // 距离太远：先寻路走到奖励旁（到了旁边再点一次奖励才拾取）
        if (!canMove) return;
        moveDirRef.current = { dx: 0, dy: 0 };
        act({ type: "move-to", x: loot.x, y: loot.y });
        return;
      }
      if (!canMove) return;
      moveDirRef.current = { dx: 0, dy: 0 };
      act({ type: "move-to", x, y });
      return;
    }
    if (!layout) {
      setSelection(null);
      return;
    }
    // 其他宿舍：只能拆除已无人存活（失守）宿舍里的建筑，返还归自己宿舍
    if (layout.id !== myDorm?.id) {
      if (!myDorm) return;
      const other = s.dorms.find((d) => d.id === layout.id);
      const building = other?.buildings.find((b) => b.x === x && b.y === y);
      if (!building) {
        setSelection(null);
        return;
      }
      const hasAlive = s.players.some((p) => p.dormId === layout.id && p.alive);
      if (hasAlive) {
        setSelection(null);
        return;
      }
      setSelection((prev) =>
        prev && prev.kind === "slot" && prev.x === x && prev.y === y && prev.dormId === layout.id
          ? null
          : { kind: "slot", x, y, dormId: layout.id },
      );
      return;
    }
    // 1) 点击自己宿舍的房门：选中后显示升级房门
    if (layout.door.x === x && layout.door.y === y) {
      setSelection((prev) => (prev?.kind === "door" ? null : { kind: "door" }));
      return;
    }
    // 2) 点击自己宿舍的双人床：选中后显示升级床铺 / 上床休息
    if (layout.bed.some((b) => b.x === x && b.y === y)) {
      setSelection((prev) => (prev?.kind === "bed" ? null : { kind: "bed" }));
      return;
    }
    // 3) 点击自己宿舍内除床以外的任意格：选中/取消选中（可建造或操作已有建筑）
    if (layout.slots.some((sl) => sl.x === x && sl.y === y)) {
      setSelection((prev) =>
        prev && prev.kind === "slot" && prev.x === x && prev.y === y && !prev.dormId ? null : { kind: "slot", x, y },
      );
      return;
    }
    setSelection(null);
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
              placeholder="填入队友分享的 5 位房间号"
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
              <li>双方准备后由一人点击「开始守夜」：所有角色从走廊出生，30 秒准备时间内点击地图（手机触屏）或 WASD/方向键（电脑）移动，走进想住的宿舍并走到床边点击「上床休息」；奖励开局即刷新在走廊，走到奖励旁点击奖励拾取。</li>
            </ol>
            <small>大厅不再选宿舍；六间宿舍大小与形状各不相同（L 形 / T 形等异形房间，各自被围墙围起且只开一扇门），每间最多住 2 人，四名 AI 伙伴也会从走廊出发各自找宿舍并上床入住。地图更大、镜头跟随角色移动。过关后所有人回到大厅重生，双方再准备开始下一关。</small>
          </div>
        </section>
        <footer>双人躺平：猛鬼进化 · 六宿舍守夜 · 服务端权威结算 · 不含任何付费抽奖</footer>
      </main>
    );
  }

  const selectionSlot = selection?.kind === "slot" ? selection : null;
  /** 选中格所属宿舍：默认自己宿舍；带 dormId 时为可拆除的已失守宿舍（门/床选中时始终是自己宿舍） */
  const selectionDorm: DormState | undefined =
    selection && s ? (selection.kind === "slot" && selection.dormId ? s.dorms.find((d) => d.id === selection.dormId) : myDorm) : undefined;
  const selectedBuilding =
    selectionSlot && selectionDorm
      ? selectionDorm.buildings.find((b) => b.x === selectionSlot.x && b.y === selectionSlot.y)
      : undefined;
  /** 选中的是否为其他宿舍（仅已无人存活时可拆，返还归自己宿舍） */
  const selectingOtherDorm = Boolean(selectionSlot?.dormId && myDorm && selectionSlot.dormId !== myDorm.id);
  const otherDormHasAlive = Boolean(
    selectingOtherDorm && s.players.some((p) => p.dormId === selectionSlot?.dormId && p.alive),
  );
  const pityEpicLeft = Math.max(0, 10 - s.pity.epic);
  const pityLegendaryLeft = Math.max(0, 30 - s.pity.legendary);
  const readyCount = humans.filter((p) => p.ready).length;
  const connectedCount = humans.filter((p) => p.connected).length;
  const bothReady = humans.length === 2 && humans.every((p) => p.ready);
  const boxRes = myDorm ?? { coins: 0, tech: 0, teamEnergy: 0, abyssShards: 0, lightning: 0 };
  const summonCount = s.ghosts.filter((g) => g.summonKind).length;
  const ghostCount = s.ghosts.length - summonCount;
  const myQuota = pickupLimit(s.wave);
  const corridorLoot = s.groundLoot ?? [];
  const unclaimedLoot = corridorLoot.filter((l) => !l.claimedBy);

  const buildAt = (kind: BuildingKind) => {
    if (!selectionSlot || !myDorm || selectionSlot.dormId) return;
    act({ type: "build", kind, x: selectionSlot.x, y: selectionSlot.y });
    setSelection(null);
  };
  const openBox = (box: BoxKind) => act({ type: "open-box", box });
  const switchSpectate = (dormId: string) => {
    setSpectateDormId(dormId);
    act({ type: "spectate", dormId });
  };
  const toggleFold = (key: "threat" | "overview" | "logs", open: boolean) => {
    setFolded((prev) => ({ ...prev, [key]: !open }));
  };

  const doorUpgradeBlocked = !myDorm || myDorm.doorHp <= 0 || myDorm.coins < doorUpgradeCost(myDorm.doorLevel);
  const bedUpgradeBlocked = !myDorm || myDorm.coins < bedUpgradeCost(myDorm.bedLevel);

  return (
    <main className="shell match-shell">
      <Header conn={conn} detail={connDetail} onLeave={leave} room={s.roomId} />

      {s.status === "lobby" ? (
        <section className="panel lobby-panel lobby-screen">
          <div className="game-title lobby-title">
            <div>
              <h2>
                {s.wave > 1 ? `第 ${s.wave} 关准备 · 房间 #${s.roomId}` : `准备守夜 · 房间 #${s.roomId}`}
              </h2>
              <span>
                {s.wave > 1
                  ? `第 ${s.wave - 1} 关已击退：所有人已回到大厅重生，所有宿舍已重置。双方准备后由房主开始第 ${s.wave} 关；开局预留 30 秒准备（走进宿舍 → 走到床边点击上床），奖励开局即刷新。`
                  : "大厅不再选宿舍：开局后所有角色（含 AI）都出生在走廊，30 秒内走进想住的宿舍并走到床边点击「上床休息」才算入住；走廊奖励开局即刷新，走到奖励旁点击奖励拾取（不会自动拾取）。"}
              </span>
            </div>
            <span className="tag lobby">{s.wave > 1 ? `第 ${s.wave} 关待开始` : "等待开局"}</span>
          </div>
          <div className="players">
            {s.players.map((p) => (
              <span key={p.id} className={p.connected ? "p-on" : "p-off"}>
                ● {p.name} · {p.connected ? "在线" : "掉线"} · {p.ready ? "已准备" : "未准备"}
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
              {bothReady
                ? s.wave > 1
                  ? `开始第 ${s.wave} 关`
                  : "开始守夜"
                : `等待准备 ${readyCount}/2`}
            </button>
            <p className="ready-help">
              当前在线 {connectedCount}/2 · 已准备 {readyCount}/2。
              {humans.length < 2
                ? "还差一位队友加入；请把房间号分享给对方。"
                : readyCount < 2
                  ? "请双方都点击「准备 / 取消准备」，开始按钮随后自动解锁。"
                  : `双方已就绪，可以开始${s.wave > 1 ? `第 ${s.wave} 关` : "守夜"}！`}
            </p>
          </div>
          <div className="how-to-play">
            <b>六宿舍守夜怎么玩？</b>
            <ol>
              <li>六间宿舍大小与形状各不相同（L 形 / T 形等异形房间），每间都由围墙完整围起且只开一扇门——门就是猛鬼进攻的位置；围墙围起来的每一格（双人床两格除外）都能建造任意建筑，围墙与房门不可建造；每间宿舍各自拥有独立的金币、闪电、科技、房门、床铺与建筑，同宿舍的两个人共享全部资源。地图更大，镜头会跟随你的角色移动。</li>
              <li>每关开局（含第一关）预留 30 秒准备：所有角色出生在走廊，点击地图任意位置（手机触屏）或用 WASD / 方向键（电脑）移动，走进想住的宿舍并走到床边点击「上床休息」才算入住；只有上床后才能建造 / 升级 / 拆除，上床前只能移动和拾取奖励。</li>
              <li>开局瞬间走廊就会刷新本关奖励（金币 / 闪电 / 维修 / 科技 / 防御塔 / 道具），走到奖励旁点击奖励拾取并计入你所在宿舍（不会自动拾取）；每人每关有拾取额度，AI 伙伴也会竞争。</li>
              <li>经济循环：床每秒产出基础金币，升级床只提高每秒金币；用金币购买游戏机产出闪电，闪电满 20 可购买矿石机，矿石机产出金币并可升级；激光炮等高等级武器还需要科技点。</li>
              <li>房门升级增加耐久上限并回满，Lv{DOOR_BUFF_LEVEL} 解锁铁壁（减伤 15%）、Lv{DOOR_BUFF_LEVEL + 2} 强化为减伤 30%；床耐久低，主要靠房门与防御塔抵挡。猛鬼在门外走廊撞门，门破后闯入拆建筑；残血会撤回出生点回血（有冷却）。</li>
              <li>每关还会随机开放 2~4 间扩建房间（房间形状、大小和房门位置每关都不一样）。有人走进房间才会铺床；准备结束还没人住的房间会收回床铺，猛鬼只会攻击有人的宿舍。</li>
              <li>建筑升级按曲线成长：炮塔 Lv1→Lv5 每秒伤害 12→100、射程 3.5→5.5 格，Lv3 / Lv5 各解锁一个特效。上床后点击建筑可看到射程圈（虚线是升级后的范围）和「当前 → 下一级」的属性对比。</li>
              <li>上床后点击自己宿舍的房门、双人床或任意非床地板格可升级 / 建造 / 拆除；也可以点击已无人存活（失守）宿舍的建筑拆除，返还归自己宿舍。击退全部猛鬼后所有人回到大厅重生，双方再准备开始下一关。</li>
            </ol>
            <small>每关结束（击退全部猛鬼）后，所有宿舍的局内资源、建筑、床铺与房门等级、背包重置，所有角色回到大厅重生，并发放击退奖励。</small>
          </div>
        </section>
      ) : (
        <>
          <section className="hud resource-hud">
            <div>
              <small>当前视角</small>
              <b>
                {viewDorm?.name ?? (inPickPhase ? "走廊 · 准备中" : "走廊（未入住）")}
                {myDorm && viewDorm?.id === myDorm.id ? " · 你的宿舍" : ""}
              </b>
            </div>
            <div>
              <small>金币（宿舍共享）</small>
              <b>◈ {viewDorm?.coins ?? 0}</b>
            </div>
            <div>
              <small>闪电（游戏机产出）</small>
              <b>ϟ {viewDorm?.lightning ?? 0}</b>
            </div>
            <div>
              <small>科技点</small>
              <b>✦ {viewDorm?.tech ?? 0}</b>
            </div>
            <div>
              <small>团队能量（跨关累计）</small>
              <b>⚡ {viewDorm?.teamEnergy ?? 0}</b>
            </div>
            <div>
              <small>深渊碎片（跨关累计）</small>
              <b>☠ {viewDorm?.abyssShards ?? 0}</b>
            </div>
            <div>
              <small>房门</small>
              <b>
                {viewDorm && viewDorm.doorHp <= 0
                  ? `已破 · Lv${viewDorm.doorLevel ?? 1}`
                  : `${Math.ceil(viewDorm?.doorHp ?? 0)}/${viewDorm?.doorMaxHp ?? 0} · Lv${viewDorm?.doorLevel ?? 1}${
                      viewDorm && doorDefenseMult(viewDorm.doorLevel ?? 1) < 1
                        ? ` · 减伤 ${Math.round((1 - doorDefenseMult(viewDorm.doorLevel ?? 1)) * 100)}%`
                        : ""
                    }`}
              </b>
            </div>
            <div>
              <small>床铺</small>
              <b>
                {Math.ceil(viewDorm?.bedHp ?? 0)}/{viewDorm?.bedMaxHp ?? 0} · Lv{viewDorm?.bedLevel ?? 1} · +
                {bedIncomePerSecond(viewDorm?.bedLevel ?? 1)}/秒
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
                  {viewDorm ? `${viewDorm.name} · 房间 #${s.roomId}` : `走廊 · 房间 #${s.roomId}`}
                </h2>
                <span>
                  {inPickPhase
                    ? `准备阶段 ${s.pickLeft} 秒：走进想住的宿舍并走到床边点击上床${
                        myDorm
                          ? `（已进入 ${myDorm.name}${myInBed ? " · 已上床" : "，走到床边点击上床"}）`
                          : "（当前在走廊）"
                      }`
                    : myDorm
                      ? `同宿舍共享资源 · 建筑 ${myDorm.buildings.length}/${MAX_BUILDINGS} · 本宿舍被 ${s.ghosts.filter((g) => g.targetDormId === myDorm.id && g.hp > 0).length} 只猛鬼锁定`
                      : "你尚未入住宿舍，请走进你的宿舍并走到床边点击上床"}
                </span>
              </div>
              <span className={`tag ${s.status}`}>
                {s.status === "playing"
                  ? inPickPhase
                    ? `准备 ${s.pickLeft}s`
                    : !alive
                      ? "观战中"
                      : myDorm && !myInBed
                        ? "未上床"
                        : "守夜中"
                  : s.status === "ended"
                    ? "守夜结束"
                    : "等待开局"}
              </span>
            </div>
            {inPickPhase && (
              <div className="pick-banner" role="status">
                <b>准备阶段 {s.pickLeft} 秒</b>
                <span>
                  {myInBed
                    ? `你已在 ${myDorm?.name ?? "宿舍"} 上床，准备结束后猛鬼来袭`
                    : myDorm
                      ? `你已进入 ${myDorm.name}：走到床边点击「上床休息」才算入住、才能建造；${isTouch ? "点击地图" : "WASD / 方向键或点击地图"}走出房门可换房`
                      : `${isTouch ? "点击地图" : "用 WASD / 方向键或点击地图"} 从走廊走进任意一间宿舍，再走到床边点击上床；走到走廊奖励旁点击奖励拾取`}
                </span>
              </div>
            )}
            <div className="canvas" ref={mountRef} />
            {s.status === "playing" && alive && (
              <div className={`move-bar ${myInBed ? "locked" : ""}`}>
                {myInBed ? (
                  <span className="bed-lock">
                    已上床 · 本关内不可自由移动；点击自己宿舍的房门 / 双人床 / 任意非床地板格建造或升级，也可点击已失守宿舍的建筑拆除（过关后回大厅重生）
                  </span>
                ) : (
                  <>
                    <div className="move-text">
                      <span className="move-hint">
                        {isTouch ? "点击地图任意位置移动" : "WASD / 方向键 或 点击地图移动"}
                        {inPickPhase
                          ? " · 走进想住的宿舍 → 走到床边点击上床（上床前只能移动；走到奖励旁点击奖励拾取）"
                          : !myDorm
                            ? " · 走进你的宿舍并走到床边点击上床"
                            : " · 走到床边点击「上床休息」后才能建造；走到走廊奖励旁点击奖励拾取"}
                      </span>
                      {myDorm && (
                        <button
                          className="bed-btn"
                          disabled={!canAct || !nearBed}
                          title={
                            nearBed
                              ? "上床后本关内不可自由移动，仍可点击房间内格子建造/升级/拆除"
                              : "请先走到床边（床铺所在的两格）再上床"
                          }
                          onClick={() => act({ type: "bed" })}
                        >
                          {nearBed ? "上床休息（已到床边）" : "上床休息（请先走到床边）"}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
            {selection && canBuild && myDorm && selectionDorm && (
              <div className="context-actions panel" role="region" aria-label="选中目标操作" ref={contextRef}>
                {selection.kind === "door" && (
                  <>
                    <div className="context-head">
                      <div>
                        <b>房门 · Lv{myDorm.doorLevel}</b>
                        <small>
                          {myDorm.doorHp <= 0
                            ? "房门已被撞破，本关无法升级；下一关重置后恢复"
                            : `耐久 ${Math.ceil(myDorm.doorHp)}/${myDorm.doorMaxHp} · 升级后上限 +${DOOR_UPGRADE_HP} 并回满耐久 · ${doorBuffText(myDorm.doorLevel)}`}
                        </small>
                      </div>
                      <button className="secondary small" onClick={() => setSelection(null)}>
                        关闭
                      </button>
                    </div>
                    <div className="actions">
                      <button
                        disabled={doorUpgradeBlocked}
                        title={
                          myDorm.doorHp <= 0
                            ? "房门已被撞破，本关无法升级"
                            : `升级房门：耐久上限 +${DOOR_UPGRADE_HP} 并回满耐久，${doorBuffText(myDorm.doorLevel + 1)}，需 ${doorUpgradeCost(myDorm.doorLevel)} 金币`
                        }
                        onClick={() => act({ type: "upgrade-door" })}
                      >
                        {myDorm.doorHp <= 0
                          ? `房门已破 · Lv${myDorm.doorLevel}`
                          : `升级房门 Lv${myDorm.doorLevel} → Lv${myDorm.doorLevel + 1} · ${doorUpgradeCost(myDorm.doorLevel)} 金币`}
                      </button>
                      {myDorm.doorHp > 0 && myDorm.doorLevel >= DOOR_BUFF_LEVEL && (
                        <span className="door-buff">
                          已生效：{doorBuffText(myDorm.doorLevel)}（当前减伤{" "}
                          {Math.round((1 - doorDefenseMult(myDorm.doorLevel)) * 100)}%）
                        </span>
                      )}
                    </div>
                  </>
                )}
                {selection.kind === "bed" && (
                  <>
                    <div className="context-head">
                      <div>
                        <b>双人床 · Lv{myDorm.bedLevel}</b>
                        <small>
                          耐久 {Math.ceil(myDorm.bedHp)}/{myDorm.bedMaxHp} · 每秒金币 {bedIncomePerSecond(myDorm.bedLevel)} →{" "}
                          {bedIncomePerSecond(myDorm.bedLevel + 1)}（升级只提升金币产出、不加床耐久；需{" "}
                          {bedUpgradeCost(myDorm.bedLevel)} 金币）
                        </small>
                      </div>
                      <button className="secondary small" onClick={() => setSelection(null)}>
                        关闭
                      </button>
                    </div>
                    <div className="actions">
                      <button
                        disabled={bedUpgradeBlocked}
                        title={`升级床铺：每秒金币 ${bedIncomePerSecond(myDorm.bedLevel)} → ${bedIncomePerSecond(myDorm.bedLevel + 1)}，需 ${bedUpgradeCost(myDorm.bedLevel)} 金币`}
                        onClick={() => act({ type: "upgrade-bed" })}
                      >
                        升级双人床 Lv{myDorm.bedLevel} → Lv{myDorm.bedLevel + 1} · {bedUpgradeCost(myDorm.bedLevel)} 金币
                      </button>
                      <button
                        className="secondary"
                        disabled={!canAct || !nearBed || myInBed}
                        title={nearBed ? "上床后本关内不可自由移动" : "请先走到床边（床铺所在的两格）再上床"}
                        onClick={() => act({ type: "bed" })}
                      >
                        {nearBed ? "上床休息（已到床边）" : "上床休息（请先走到床边）"}
                      </button>
                    </div>
                  </>
                )}
                {selection.kind === "slot" && (
                  <>
                    <div className="context-head">
                      <div>
                        <b>
                          {selectedBuilding
                            ? selectingOtherDorm
                              ? `${selectionDorm.name} · ${buildingInfo[selectedBuilding.kind].name} Lv${selectedBuilding.level}`
                              : `${buildingInfo[selectedBuilding.kind].name} · Lv${selectedBuilding.level}`
                            : `空建筑格 (${selection.x},${selection.y})`}
                        </b>
                        <small>
                          {selectedBuilding
                            ? selectingOtherDorm
                              ? otherDormHasAlive
                                ? "该宿舍仍有存活角色，无法拆除"
                                : `该宿舍已无人存活 · 拆除后返还 ${sellRefundText(selectedBuilding.kind)} 到 ${myDorm.name}`
                              : `耐久 ${Math.ceil(selectedBuilding.hp)}/${selectedBuilding.maxHp} · 可升级或拆除返还一半造价`
                            : `选择要建造的建筑（建筑 ${myDorm.buildings.length}/${MAX_BUILDINGS} · 金币 ${myDorm.coins} · 闪电 ${myDorm.lightning ?? 0} · 科技 ${myDorm.tech}）`}
                        </small>
                      </div>
                      <button className="secondary small" onClick={() => setSelection(null)}>
                        关闭
                      </button>
                    </div>
                    <div className="actions context-build">
                      {!selectedBuilding &&
                        !selectingOtherDorm &&
                        (Object.keys(buildingInfo) as BuildingKind[]).map((k) => {
                          const info = buildingInfo[k];
                          const disabled =
                            !canBuild ||
                            myDorm.coins < info.cost ||
                            (myDorm.lightning ?? 0) < (info.lightningCost ?? 0) ||
                            myDorm.tech < (info.techCost ?? 0) ||
                            myDorm.buildings.length >= MAX_BUILDINGS;
                          return (
                            <button
                              className={`secondary build-option build-option-${k}`}
                              key={k}
                              disabled={disabled}
                              title={`${info.desc}（${buildCostText(k)}）Lv1：${buildingStatLines(k, 1)
                                .map((l) => `${l.label} ${l.value}`)
                                .join(" · ")}`}
                              onMouseEnter={() => setPreviewKind(k)}
                              onMouseLeave={() => setPreviewKind(null)}
                              onFocus={() => setPreviewKind(k)}
                              onBlur={() => setPreviewKind(null)}
                              onClick={() => buildAt(k)}
                            >
                              {info.name} · {buildCostText(k)}
                            </button>
                          );
                        })}
                      {selectedBuilding && selectingOtherDorm && (
                        <button
                          className="danger"
                          disabled={otherDormHasAlive}
                          title={
                            otherDormHasAlive
                              ? "该宿舍仍有存活角色，无法拆除"
                              : `拆除后返还 ${sellRefundText(selectedBuilding.kind)} 到 ${myDorm.name}`
                          }
                          onClick={() => {
                            act({
                              type: "sell",
                              x: selectedBuilding.x,
                              y: selectedBuilding.y,
                              dormId: selectionSlot?.dormId,
                            });
                            setSelection(null);
                          }}
                        >
                          {otherDormHasAlive
                            ? "该宿舍仍有存活角色，无法拆除"
                            : `拆除（返还 ${sellRefundText(selectedBuilding.kind)} → ${myDorm.name}）`}
                        </button>
                      )}
                      {selectedBuilding && !selectingOtherDorm && (
                        <div className="building-stats" aria-label="建筑属性">
                          {statCompare(selectedBuilding.kind, selectedBuilding.level).map((line) => (
                            <span key={line.label} className={line.next ? "stat up" : "stat"}>
                              {line.label} <b>{line.cur}</b>
                              {line.next && <em> → {line.next}</em>}
                            </span>
                          ))}
                          {BUILDING_PERKS[selectedBuilding.kind] &&
                            Object.entries(BUILDING_PERKS[selectedBuilding.kind]!).map(([lv, text]) => (
                              <span
                                key={lv}
                                className={selectedBuilding.level >= Number(lv) ? "perk on" : "perk"}
                                title={selectedBuilding.level >= Number(lv) ? "已解锁" : `升到 Lv${lv} 解锁`}
                              >
                                {selectedBuilding.level >= Number(lv) ? "✓" : `Lv${lv}`} {text}
                              </span>
                            ))}
                          {(() => {
                            const np = nextPerk(selectedBuilding.kind, selectedBuilding.level);
                            return np && np.level === selectedBuilding.level + 1 ? (
                              <span className="perk next">下一级解锁：{np.text}</span>
                            ) : null;
                          })()}
                        </div>
                      )}
                      {selectedBuilding && !selectingOtherDorm && (
                        <>
                          <button
                            className="upgrade-building"
                            disabled={
                              selectedBuilding.level >= MAX_BUILDING_LEVEL ||
                              myDorm.coins < buildingUpgradeCost(selectedBuilding.kind, selectedBuilding.level) ||
                              myDorm.tech < buildingTechCost(selectedBuilding.kind, selectedBuilding.level)
                            }
                            title={
                              selectedBuilding.level >= MAX_BUILDING_LEVEL
                                ? "该建筑已达到最高等级"
                                : `升级后：${statCompare(selectedBuilding.kind, selectedBuilding.level)
                                    .filter((l) => l.next)
                                    .map((l) => `${l.label} ${l.cur}→${l.next}`)
                                    .join("，")}；需要 ${upgradeCostText(selectedBuilding.kind, selectedBuilding.level)}`
                            }
                            onClick={() => act({ type: "upgrade-building", x: selectedBuilding.x, y: selectedBuilding.y })}
                          >
                            {selectedBuilding.level >= MAX_BUILDING_LEVEL
                              ? `${buildingInfo[selectedBuilding.kind].name} 已满级`
                              : `升级 Lv${selectedBuilding.level} → Lv${selectedBuilding.level + 1} · ${upgradeCostText(selectedBuilding.kind, selectedBuilding.level)}`}
                          </button>
                          <button
                            className="danger"
                            onClick={() => {
                              act({ type: "sell", x: selectedBuilding.x, y: selectedBuilding.y });
                              setSelection(null);
                            }}
                          >
                            拆除（返还 {sellRefundText(selectedBuilding.kind)}）
                          </button>
                        </>
                      )}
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
                猛鬼 <b>{ghostCount}</b> 只
                {summonCount > 0 ? ` · 召唤物 ${summonCount} 只` : ""}
                {inPickPhase ? "（准备结束后来袭）" : ""}
              </span>
              <span>击退全部猛鬼：所有人回到大厅重生，双方再准备开始下一关；团队能量 +1、深渊碎片 +1（跨关累计、全队共享），并重置局内资源；下一关扩建房间重新随机</span>
            </div>
            <p className="map-hint">
              {alive
                ? myInBed
                  ? "你已上床：点击自己宿舍的房门 / 双人床 / 任意非床地板格可升级或建造；点击已无人存活（失守）宿舍的建筑可拆除，返还归自己宿舍。"
                  : `${isTouch ? "点击地图任意位置" : "WASD / 方向键 或 点击地图"}移动${inPickPhase ? "，走进想住的宿舍并走到床边点击上床" : "，走到床边点击上床"}；走到走廊奖励旁点击奖励拾取（不会自动拾取，每人每关 ${myQuota} 件）。`
                : "你已阵亡，点击地图上任意宿舍（或下方总览卡片）可切换观战视角。"}
            </p>

            <section className="ground-loot panel">
              <div className="game-title">
                <h3>走廊公共奖励</h3>
                <small>
                  每关开局瞬间刷新在房间外走廊，先到先得；走到奖励旁<strong>点击奖励</strong>拾取并计入你所在宿舍（需先走进宿舍，不会自动拾取）。每人每关最多 {myQuota} 件（每 3 关 +1），AI 伙伴也会竞争。
                </small>
              </div>
              <div className="loot-legend">
                {QUALITY_ORDER.map((q) => (
                  <span key={q} style={{ color: lootQualityCss[q] }}>
                    ◆ {lootQualityNames[q]}
                  </span>
                ))}
                <span>走廊剩余 {unclaimedLoot.length} 件</span>
                {myDorm && (
                  <span className={canAct ? "quota" : "quota spent"}>
                    你的额度 {me?.pickupsThisWave ?? 0}/{myQuota}
                  </span>
                )}
              </div>
              <div className="loot-list">
                {corridorLoot.map((l) => {
                  const claimer = l.claimedBy ? s.players.find((p) => p.id === l.claimedBy) : null;
                  return (
                    <button
                      type="button"
                      key={l.id}
                      className={`loot-chip ${claimer ? "claimed" : ""}`}
                      style={{ borderColor: lootQualityCss[l.quality], color: claimer ? undefined : lootQualityCss[l.quality] }}
                      disabled={Boolean(claimer) || !alive || myInBed}
                      title={
                        claimer
                          ? `已被 ${claimer.name} 拾取`
                          : myInBed
                            ? "已上床，本关无法拾取"
                            : "走到奖励旁点击拾取（也可直接点这里尝试拾取）"
                      }
                      onClick={() => {
                        if (!claimer && alive && !myInBed) act({ type: "pickup-loot", lootId: l.id });
                      }}
                    >
                      ◆ {lootQualityNames[l.quality]}·{lootKindNames[l.kind]}
                      {l.kind === "tower" ? ` Lv${l.amount}` : l.kind === "item" ? "" : ` +${l.amount}`} · ({l.x},{l.y}) ·{" "}
                      {claimer ? `已被 ${claimer.name} 拾取` : "未领取 · 点击拾取"}
                    </button>
                  );
                })}
                {corridorLoot.length === 0 && (
                  <small>本关走廊没有可拾取的地面奖励。</small>
                )}
              </div>
            </section>

            <div className="players stage-players">
              {s.players.map((p) => {
                const dorm = s.dorms.find((d) => d.id === p.dormId);
                const cls = !p.alive ? "p-dead" : p.connected || p.isAI ? "p-on" : "p-off";
                return (
                  <span key={p.id} className={cls}>
                    ● {p.name} · {dorm ? dorm.name : "走廊"} · {p.isAI ? "AI 伙伴" : p.connected ? "在线" : "掉线"} ·{" "}
                    {p.alive ? (p.inBed ? "已上床" : "存活") : "阵亡"}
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
            <div className="panel economy-panel">
              <div className="game-title">
                <h2>梦境盲盒 · {myDorm ? myDorm.name : "未入住宿舍"}</h2>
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

          <details
            className="panel fold-panel ghost threat-panel"
            open={!folded.threat}
            onToggle={(e) => toggleFold("threat", (e.currentTarget as HTMLDetailsElement).open)}
          >
            <summary>
              <span className="fold-title">猛鬼情报</span>
              <span className="tag">
                {inPickPhase ? `准备 ${s.pickLeft}s` : `猛鬼 ${ghostCount} 只${summonCount > 0 ? ` + 召唤物 ${summonCount}` : ""}`}
              </span>
            </summary>
            <div className="fold-body">
              {s.ghosts.length === 0 ? (
                <p>
                  {s.status === "playing"
                    ? inPickPhase
                      ? `准备阶段 ${s.pickLeft} 秒，结束后猛鬼来袭`
                      : "等待猛鬼现身"
                    : "对局已结束"}
                </p>
              ) : (
                <div className="ghost-list">
                  {s.ghosts.map((g) => {
                    const kindLabel = g.summonKind === "imp" ? "小鬼" : g.summonKind === "clone" ? "分身" : "猛鬼";
                    const minions = g.summonKind ? 0 : s.ghosts.filter((x) => x.summonerId === g.id).length;
                    return (
                      <div key={g.id} className={`ghost-row ${g.summonKind ? "summon" : ""}`}>
                        <b style={{ color: pathHex(g.path) }}>
                          {pathNames[g.path]}{kindLabel} · Lv{g.level}
                          {g.summonKind ? "（召唤物）" : ""}
                        </b>
                        <span>目标 {s.dorms.find((d) => d.id === g.targetDormId)?.name ?? "?"}</span>
                        <span>
                          生命 {Math.ceil(g.hp)}/{g.maxHp}
                        </span>
                        <span>攻击 {g.attack}</span>
                        <span>怒气 {Math.round(g.rage)}%</span>
                        <span>成长 {g.growth ?? 0}</span>
                        <span>进化 {g.evolution}</span>
                        {!g.summonKind && <span>召唤 {Math.max(0, Math.ceil(g.summonCd ?? 0))}s</span>}
                        {minions > 0 && <em>召唤物 {minions} 只</em>}
                        {g.stun > 0 && <em>冻结 {g.stun}s</em>}
                        {g.boost > 0 && <em>狂怒 {g.boost}s</em>}
                        {g.mode === "retreat" && <em>残血撤退</em>}
                        {g.mode === "heal" && <em>回血中（冷却 {Math.max(0, Math.ceil(g.healCd ?? 0))}s）</em>}
                        <span className="hpbar">
                          <i style={{ width: `${Math.max(0, Math.min(100, (g.hp / g.maxHp) * 100))}%` }} />
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </details>

          <details
            className="panel fold-panel dorm-overview"
            open={!folded.overview}
            onToggle={(e) => toggleFold("overview", (e.currentTarget as HTMLDetailsElement).open)}
          >
            <summary>
              <span className="fold-title">宿舍总览</span>
              <span className="fold-sub">金色边框为当前视角</span>
            </summary>
            <div className="fold-body">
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
                      金币 {d.coins} · 闪电 {d.lightning ?? 0} · 科技 {d.tech} · 建筑 {d.buildings.length}/{MAX_BUILDINGS}
                    </small>
                    <div className="mini-bars">
                      <span>
                        门 Lv{d.doorLevel} {Math.ceil(d.doorHp)}/{d.doorMaxHp}
                        {d.doorHp <= 0
                          ? " · 已破"
                          : doorDefenseMult(d.doorLevel) < 1
                            ? ` · 减伤 ${Math.round((1 - doorDefenseMult(d.doorLevel)) * 100)}%`
                            : ""}
                      </span>
                      <span>
                        床 {Math.ceil(d.bedHp)}/{d.bedMaxHp} · Lv{d.bedLevel} · +{bedIncomePerSecond(d.bedLevel)}/秒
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
            </div>
          </details>
          </aside>

          <details
            className="panel fold-panel event-panel"
            open={!folded.logs}
            onToggle={(e) => toggleFold("logs", (e.currentTarget as HTMLDetailsElement).open)}
          >
            <summary>
              <span className="fold-title">守夜记录</span>
            </summary>
            <div className="fold-body">
              <div className="logs">
                {s.log.slice(0, 8).map((x, i) => (
                  <p key={i}>{x}</p>
                ))}
              </div>
            </div>
          </details>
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
        <p>同床共建，双人守夜；六间宿舍 + 每关随机扩建房间，各自为战。</p>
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

