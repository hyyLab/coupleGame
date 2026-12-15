import { GameRoom } from "./game-room";

export { GameRoom };

interface Env {
  ROOMS: DurableObjectNamespace;
  ASSETS?: Fetcher;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "Content-Type",
};

const json = (x: unknown, status = 200) =>
  Response.json(x, { status, headers: CORS });

/** 房间码：去掉易混淆字符（I/L/O/0/1）的 5 位编码 */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function genRoomCode(): string {
  const buf = new Uint8Array(5);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => ALPHABET[n % ALPHABET.length]).join("");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return json({}, 204);

    if (url.pathname === "/api/health") {
      return json({ ok: true, service: "couplegame-worker", time: Date.now() });
    }

    // 创建房间：生成房间码并初始化对应的 Durable Object
    if (url.pathname === "/api/rooms" && request.method === "POST") {
      const roomId = genRoomCode();
      const stub = env.ROOMS.get(env.ROOMS.idFromName(roomId));
      await stub.fetch(`https://room.internal/init?roomId=${roomId}`);
      return json({ roomId });
    }

    const wsMatch = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,8})\/ws$/);
    if (wsMatch) {
      const roomId = wsMatch[1].toUpperCase();
      const stub = env.ROOMS.get(env.ROOMS.idFromName(roomId));
      // 透传原始查询参数（name、token）
      return stub.fetch(request);
    }

    const infoMatch = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,8})$/);
    if (infoMatch && request.method === "GET") {
      const roomId = infoMatch[1].toUpperCase();
      const stub = env.ROOMS.get(env.ROOMS.idFromName(roomId));
      const res = await stub.fetch(`https://room.internal/info?roomId=${roomId}`);
      const body = (await res.json()) as unknown;
      return json(body);
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ error: "Not found" }, 404);
    }

    // 其余路径交给静态资源（Workers Assets），本地/未配置时返回 404
    if (env.ASSETS) {
      try {
        return await env.ASSETS.fetch(request);
      } catch {
        return json({ error: "Assets unavailable" }, 404);
      }
    }
    return json({ error: "Not found" }, 404);
  },
} satisfies ExportedHandler<Env>;
