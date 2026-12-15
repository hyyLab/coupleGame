/**
 * 双客户端联机冒烟测试：针对 wrangler dev（本地 Miniflare）或线上 Worker。
 * 用法：node scripts/two_client_test.mjs [BASE_URL]
 * 验证：创建房间 → 双人加入 → 状态一致 → 第三人拒绝 → 开局 → 断线 → 重连 → alarm 走秒。
 */
const BASE = process.argv[2] || "http://127.0.0.1:8787";
const results = [];
const ok = (name, pass, detail = "") => {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? "  -- " + detail : ""}`);
};

function wsUrl(base, room, name, token) {
  const u = new URL(`/api/rooms/${room}/ws`, base);
  u.protocol = u.protocol.replace("http", "ws");
  u.searchParams.set("name", name);
  if (token) u.searchParams.set("token", token);
  return u.toString();
}

/** 简化客户端：收集状态消息 */
function makeClient(label) {
  const c = {
    label,
    ws: null,
    states: [],
    errors: [],
    closed: false,
    token: null,
    send(action) {
      if (c.ws && c.ws.readyState === 1) c.ws.send(JSON.stringify(action));
    },
    async open(room, name, token) {
      const ws = new WebSocket(wsUrl(BASE, room, name, token));
      c.ws = ws;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${label} 连接超时`)), 8000);
        ws.onopen = () => {
          clearTimeout(timer);
          resolve();
        };
        ws.onerror = () => {
          clearTimeout(timer);
          reject(new Error(`${label} 连接失败`));
        };
        ws.onclose = () => {
          c.closed = true;
        };
        ws.onmessage = (e) => {
          const m = JSON.parse(String(e.data));
          if (m.type === "state") {
            c.states.push(m.state);
            const me = m.state.players.find((p) => p.name === name);
            if (me?.token) c.token = me.token;
          }
          if (m.type === "error") c.errors.push(m.message);
        };
      });
    },
    latest() {
      return c.states[c.states.length - 1];
    },
    close() {
      try {
        c.ws?.close();
      } catch {
        /* ignore */
      }
    },
  };
  return c;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // 1. 创建房间
  const createRes = await fetch(`${BASE}/api/rooms`, { method: "POST" });
  const { roomId } = await createRes.json();
  ok("创建房间", /^[A-Z0-9]{4,8}$/.test(roomId), `roomId=${roomId}`);

  // 2. 双人加入
  const a = makeClient("A");
  const b = makeClient("B");
  await a.open(roomId, "阿明");
  await b.open(roomId, "阿红");
  await sleep(300);
  const sa = a.latest();
  const sb = b.latest();
  ok("两名玩家加入", sa?.players?.length === 2 && sb?.players?.length === 2);
  ok("双方状态一致", JSON.stringify(sa) === JSON.stringify(sb));
  const tokenA = a.token;

  // 3. 第三人被拒
  let thirdRejected = false;
  try {
    const c3 = makeClient("C");
    await c3.open(roomId, "第三人");
    thirdRejected = c3.errors.length > 0 || c3.closed;
    c3.close();
  } catch {
    thirdRejected = true; // 握手被服务端拒绝也算通过
  }
  ok("第三名玩家被拒绝", thirdRejected);

  // 4. 双方准备并开始
  a.send({ type: "ready" });
  b.send({ type: "ready" });
  await sleep(200);
  a.send({ type: "start" });
  await sleep(300);
  ok("开局进入 playing", a.latest()?.status === "playing" && b.latest()?.status === "playing");

  // 5. 建造同步
  a.send({ type: "build", kind: "turret" });
  await sleep(300);
  const sa2 = a.latest();
  const sb2 = b.latest();
  ok("建造动作双端同步", sa2?.buildings?.length === 1 && JSON.stringify(sa2) === JSON.stringify(sb2));

  // 6. alarm 走秒（观察 2.5 秒）
  const e0 = a.latest()?.elapsed ?? 0;
  await sleep(2500);
  const e1 = a.latest()?.elapsed ?? 0;
  ok("服务端 alarm 自动走秒", e1 > e0, `elapsed ${e0} → ${e1}`);

  // 7. A 断线
  a.close();
  await sleep(400);
  const seenOffline = b.latest()?.players?.some((p) => p.name === "阿明" && p.connected === false);
  ok("B 看到对方断线", seenOffline);

  // 8. A 用同一 token 重连，身份恢复
  const a2 = makeClient("A2");
  await a2.open(roomId, "阿明", tokenA);
  await sleep(300);
  const players = a2.latest()?.players ?? [];
  const me = players.find((p) => p.name === "阿明");
  ok("断线重连身份恢复", me?.connected === true && players.length === 2, `token=${tokenA?.slice(0, 8)}…`);
  ok("重连后状态一致", JSON.stringify(a2.latest()) === JSON.stringify(b.latest()));

  // 9. 全员断线后房间仍可查询
  a2.close();
  b.close();
  await sleep(300);
  const info1 = await (await fetch(`${BASE}/api/rooms/${roomId}`)).json();
  await sleep(2200);
  const info2 = await (await fetch(`${BASE}/api/rooms/${roomId}`)).json();
  ok("全员断线后房间仍可查询且未被破坏", info1.status === "playing" && info2.status === "playing", `status=${info2.status}`);

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error("测试脚本异常:", e);
  process.exit(1);
});
