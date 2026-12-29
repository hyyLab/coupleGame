import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../worker/index";
import { Matchmaker, MATCH_TIMEOUT_MS } from "../worker/matchmaker";

class Socket {
  readyState: number = WebSocket.OPEN;
  attachment: unknown;
  messages: { type: string; roomId?: string; expiresAt?: number }[] = [];
  serializeAttachment(value: unknown) { this.attachment = value; }
  deserializeAttachment() { return this.attachment; }
  send(message: string) { this.messages.push(JSON.parse(message)); }
  close() { this.readyState = WebSocket.CLOSED; }
  get last() { return this.messages.at(-1); }
  get ws() { return this as unknown as WebSocket; }
}

class State {
  sockets: Socket[] = [];
  tasks: Promise<void>[] = [];
  deadline: number | null = null;
  storage = {
    setAlarm: async (t: number) => { this.deadline = t; },
    deleteAlarm: async () => { this.deadline = null; },
  };
  getWebSockets() { return this.sockets; }
  acceptWebSocket(ws: Socket) { this.sockets.push(ws); }
  waitUntil(p: Promise<void>) { this.tasks.push(p); }
  async drain() {
    while (this.tasks.length) await Promise.all(this.tasks.splice(0));
  }
}

function namespace(fetch: (request: Request) => Promise<Response>) {
  return {
    idFromName: (name: string) => name,
    get: () => ({ fetch: (input: RequestInfo, init?: RequestInit) => fetch(new Request(input, init)) }),
  } as unknown as DurableObjectNamespace;
}

function request(seat = crypto.randomUUID()) {
  return new Request("https://game.test/api/match", {
    headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": "cg-v2, seat." + seat },
  });
}

function setup() {
  const state = new State();
  const creates: { id: string; seats?: string[] }[] = [];
  const init = vi.fn(async () => Response.json({ ok: true }));
  const ROOMS = namespace(async (req) => {
    const url = new URL(req.url);
    if (url.pathname === "/info") return Response.json({ error: "房间不存在" }, { status: 404 });
    expect(req.method).toBe("POST");
    expect(url.pathname).toBe("/init");
    const { seats } = await req.json() as { seats?: string[] };
    creates.push({ id: url.searchParams.get("roomId")!, seats });
    return init();
  });
  const restore = () => new Matchmaker(state as unknown as DurableObjectState, { ROOMS });
  const queue = restore();
  const env = { ROOMS, MATCHMAKER: namespace((req) => queue.fetch(req)) };
  const join = async (seat?: ReturnType<typeof crypto.randomUUID>) => {
    const response = await worker.fetch(request(seat), env);
    expect(response.status).toBe(101);
    expect(response.headers.get("Sec-WebSocket-Protocol")).toBe("cg-v2");
    return state.sockets.at(-1)!;
  };
  return { state, creates, init, restore, queue, env, join };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("WebSocketPair", class {
    0 = new Socket();
    1 = new Socket();
  });
  // Node 的原生 Response 禁止 101。仅升级请求使用桩，保留其余状态与响应体。
  vi.stubGlobal("Response", class extends Response {
    constructor(body: BodyInit | null, init: ResponseInit) {
      if (init.status === 101) {
        super(null, { headers: init.headers });
        Object.defineProperty(this, "status", { value: 101 });
      } else super(body, init);
    }
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("公开匹配队列", () => {
  it("只允许有效席位的 WebSocket，拒绝同一席位自配", async () => {
    const { queue, join, creates } = setup();
    expect((await queue.fetch(new Request("https://game.test/api/match"))).status).toBe(426);
    const malformed = request();
    malformed.headers.delete("Sec-WebSocket-Protocol");
    expect((await queue.fetch(malformed)).status).toBe(400);
    const seat = crypto.randomUUID();
    const a = await join(seat);
    expect((await queue.fetch(request(seat))).status).toBe(409);
    expect(a.last?.type).toBe("waiting");
    expect(creates).toHaveLength(0);
  });

  it("私房不进队列，两个真人只拿到同一个新房号，房间不存在透传 404", async () => {
    const { state, join, env, creates } = setup();
    const a = await join();
    const privateRoom = await worker.fetch(new Request("https://game.test/api/rooms", { method: "POST" }), env);
    expect(privateRoom.status).toBe(200);
    expect(creates[0].seats).toBeUndefined();
    expect(a.last?.type).toBe("waiting");
    const b = await join();
    await state.drain();
    expect(creates).toHaveLength(2);
    expect(creates[1].seats).toHaveLength(2);
    expect(a.last).toEqual({ type: "matched", roomId: creates[1].id });
    expect(b.last).toEqual(a.last);
    expect(state.deadline).toBeNull();
    expect((await worker.fetch(new Request("https://game.test/api/rooms/ABCDE"), env)).status).toBe(404);
  });

  it("主动取消、掉线、异常关闭均移出队列，可重新排队", async () => {
    const { state, queue, join, creates } = setup();
    const seat = crypto.randomUUID();
    const a = await join(seat);
    await queue.webSocketMessage(a.ws, JSON.stringify({ type: "cancel" }));
    expect(a.last?.type).toBe("cancelled");
    await queue.webSocketClose((await join(seat)).ws);
    await queue.webSocketError((await join()).ws);
    expect(state.deadline).toBeNull();
    const b = await join();
    expect(creates).toHaveLength(0);
    await join(seat);
    await state.drain();
    expect(b.last?.type).toBe("matched");
  });

  it("休眠后依据原截止时间清理，迟到的新玩家不会匹配过期席位", async () => {
    const { state, join, restore, creates } = setup();
    const a = await join();
    expect(state.deadline).toBe(Date.now() + MATCH_TIMEOUT_MS);
    expect(a.last?.expiresAt).toBe(state.deadline);
    vi.setSystemTime(state.deadline!);
    await restore().alarm();
    expect(a.last?.type).toBe("timeout");
    expect(state.deadline).toBeNull();
    const b = await join();
    vi.setSystemTime(Date.now() + MATCH_TIMEOUT_MS);
    const c = await join();
    expect(b.last?.type).toBe("timeout");
    expect(c.last?.type).toBe("waiting");
    expect(creates).toHaveLength(0);
  });

  it("建房未返回时取消，另一人保留队列并与下一位配对", async () => {
    const { state, queue, join, creates, init } = setup();
    let complete!: (response: Response) => void;
    init.mockImplementationOnce(() => new Promise<Response>((resolve) => { complete = resolve; }));
    const a = await join();
    const b = await join();
    const c = await join();
    await queue.webSocketMessage(a.ws, '{"type":"cancel"}');
    complete(Response.json({ ok: true }));
    await state.drain();
    expect(creates).toHaveLength(2);
    expect(a.last?.type).toBe("cancelled");
    expect(b.last).toEqual({ type: "matched", roomId: creates[1].id });
    expect(c.last).toEqual(b.last);
  });

  it("四人并发进入时不重复分配，冲突房号自动换号", async () => {
    const { state, join, creates, init } = setup();
    init.mockResolvedValueOnce(Response.json({}, { status: 409 }));
    await Promise.all(Array.from({ length: 4 }, () => join()));
    await state.drain();
    expect(creates).toHaveLength(3);
    const rooms = state.sockets.map((ws) => ws.last?.roomId);
    expect(new Set(rooms).size).toBe(2);
    expect(state.sockets.every((ws) => ws.last?.type === "matched" && ws.messages.length === 2)).toBe(true);
    expect(rooms.filter((id) => id === rooms[0])).toHaveLength(2);
    expect(new Set(creates.slice(1).flatMap((c) => c.seats)).size).toBe(4);
  });

  it("建房失败时两端均可重新匹配", async () => {
    const { state, join, init } = setup();
    init.mockRejectedValueOnce(new Error("Unavailable"));
    const a = await join();
    const b = await join();
    await state.drain();
    expect(a.last?.type).toBe("error");
    expect(b.last?.type).toBe("error");
    expect(state.deadline).toBeNull();
    expect((await join()).last?.type).toBe("waiting");
  });
});
