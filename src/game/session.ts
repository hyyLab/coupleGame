export interface Session {
  room: string;
  name: string;
  seat: string;
}

const SESSION_KEY = "cg_session_v2";
const ROOM_CODE = /^[A-Z0-9]{5}$/;
const base = () => import.meta.env.VITE_API_BASE || location.origin;

export function invitationRoom(): string {
  const code = new URLSearchParams(location.search).get("room")?.toUpperCase();
  return code && ROOM_CODE.test(code) ? code : "";
}

export function invitationLink(room: string): string {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set("room", room);
  return url.href;
}

// 新标签页可能继承 opener 的 sessionStorage，只有原页面刷新时才恢复。
// 每次主动加入（包括从邀请链接加入）都生成新席位。
export function restoredSession(): Session | null {
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type !== "reload" && nav?.type !== "back_forward") return null;
    const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null") as Session | null;
    if (!saved || !ROOM_CODE.test(saved.room) || saved.room !== history.state?.cgRoom ||
        typeof saved.name !== "string" || !/^[a-f0-9-]{36}$/.test(saved.seat)) return null;
    return saved;
  } catch {
    return null;
  }
}

export function remember(session: Session | null) {
  try {
    if (session) sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // 禁用浏览器存储时，当前页面内仍可自动重连。
  }
  history.replaceState({ ...history.state, cgRoom: session?.room ?? null }, "", location.pathname);
}

export function newSeat(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  // 局域网 HTTP 下 randomUUID 不可用，getRandomValues 仍可用。
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export async function createRoom(): Promise<string> {
  const response = await fetch(new URL("/api/rooms", base()), {
    method: "POST", signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("创建房间失败，请稍后重试");
  return ((await response.json()) as { roomId: string }).roomId;
}

export async function checkRoom(code: string): Promise<void> {
  if (!ROOM_CODE.test(code)) throw new Error("请输入 5 位房间号");
  const response = await fetch(new URL("/api/rooms/" + code, base()), {
    cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  if (response.status === 404) throw new Error("房间不存在或已过期，请核对邀请链接或房间号");
  if (!response.ok) throw new Error("暂时无法查询房间");
  const info = await response.json() as { matched: boolean; players: { isAI: boolean }[] };
  if (info.matched) throw new Error("这是匹配房间，请通过快速匹配寻找搭档");
  if (info.players.filter(p => !p.isAI).length >= 2) {
    throw new Error("房间已满。意外掉线的席位会保留 60 秒");
  }
}

export function socket(path: string, seat: string, params?: URLSearchParams) {
  const url = new URL(path, base());
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  if (params) url.search = params.toString();
  return new WebSocket(url, ["cg-v2", "seat." + seat]);
}
