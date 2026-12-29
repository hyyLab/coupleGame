import { createRoom } from "./create-room";

export { GameRoom } from "./game-room";
export { Matchmaker } from "./matchmaker";

interface Env {
  ROOMS: DurableObjectNamespace;
  MATCHMAKER: DurableObjectNamespace;
  ASSETS?: Fetcher;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "Content-Type",
};

const json = (x: unknown, status = 200) =>
  Response.json(x, { status, headers: CORS });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === "/api/health") {
      return json({ ok: true, service: "couplegame-worker", time: Date.now() });
    }

    // 私人房间只发放房间码，不向公开队列登记。
    if (url.pathname === "/api/rooms" && request.method === "POST") {
      try {
        return json({ roomId: await createRoom(env.ROOMS) });
      } catch {
        return json({ error: "暂时无法创建房间，请重试" }, 503);
      }
    }

    if (url.pathname === "/api/match") {
      return env.MATCHMAKER.get(env.MATCHMAKER.idFromName("public")).fetch(request);
    }

    const wsMatch = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,8})\/ws$/);
    if (wsMatch) {
      const roomId = wsMatch[1].toUpperCase();
      const stub = env.ROOMS.get(env.ROOMS.idFromName(roomId));
      return stub.fetch(request);
    }

    const infoMatch = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,8})$/);
    if (infoMatch && request.method === "GET") {
      const roomId = infoMatch[1].toUpperCase();
      const stub = env.ROOMS.get(env.ROOMS.idFromName(roomId));
      const res = await stub.fetch(`https://room.internal/info?roomId=${roomId}`);
      const body = (await res.json()) as unknown;
      return json(body, res.status);
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ error: "Not found" }, 404);
    }

    // 其余路径交给静态资源（Workers Assets），本地/未配置时返回 404
    if (env.ASSETS) {
      try {
        const res = await env.ASSETS.fetch(request);
        // 缺失的 /assets/* 不能回退成首页 HTML：部署传播窗口内若把 200 HTML 缓存在资源 URL 上，
        // 浏览器会拿到 HTML 当 JS 解析导致白屏。资源路径一律按真实文件返回，缺失给 404。
        if (url.pathname.startsWith("/assets/") && (res.headers.get("content-type") || "").includes("text/html")) {
          return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
        }
        return res;
      } catch {
        return json({ error: "Assets unavailable" }, 404);
      }
    }
    return json({ error: "Not found" }, 404);
  },
} satisfies ExportedHandler<Env>;
