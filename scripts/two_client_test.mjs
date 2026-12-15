/**
 * 双客户端联机冒烟测试：针对 wrangler dev（本地 Miniflare）或线上 Worker。
 * 用法：node scripts/two_client_test.mjs [BASE_URL]
 * 验证：创建房间 → 双人加入 → 选同一宿舍 → 第三人拒绝 → 开局(2 真人+4 AI) →
 *       共享宿舍建造同步 → 跨宿舍拒绝 → 地面奖励首领取/重复拒绝 → 断线 → 重连恢复 → alarm 走秒。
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

async function waitFor(fn, timeout = 4000, interval = 120) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = fn();
    if (v) return v;
    await sleep(interval);
  }
  return undefined;
}

/** 等待两端最新权威状态一致（服务端每秒广播，允许短暂重试） */
async function sameState(a, b, timeout = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const la = a.latest();
    const lb = b.latest();
    if (la && lb && JSON.stringify(la) === JSON.stringify(lb)) return true;
    await sleep(120);
  }
  return false;
}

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
  await waitFor(() => a.latest() && b.latest());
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

  // 4. 两名真人选择同一间宿舍 dorm-1
  a.send({ type: "choose-dorm", dormId: "dorm-1" });
  await sleep(120);
  b.send({ type: "choose-dorm", dormId: "dorm-1" });
  const picked = await waitFor(() => {
    const st = a.latest();
    return st?.players?.filter((p) => p.dormId === "dorm-1").length === 2 ? st : undefined;
  });
  ok(
    "两名真人选择同一宿舍",
    Boolean(picked) && picked.players.every((p) => !p.isAI && p.dormId === "dorm-1"),
    picked ? `players=${picked.players.map((p) => `${p.name}@${p.dormId}`).join(",")}` : "timeout",
  );

  // 5. 双方准备并开始
  a.send({ type: "ready" });
  b.send({ type: "ready" });
  await sleep(200);
  a.send({ type: "start" });
  const started = await waitFor(() => {
    const st = a.latest();
    return st?.status === "playing" ? st : undefined;
  });
  ok("开局进入 playing", Boolean(started) && b.latest()?.status === "playing");

  // 6. 开局后 2 真人 + 4 AI
  const humans = started?.players.filter((p) => !p.isAI) ?? [];
  const ais = started?.players.filter((p) => p.isAI) ?? [];
  ok("开局后 2 真人 + 4 AI（共 6 人）", humans.length === 2 && ais.length === 4 && started?.players.length === 6, `humans=${humans.length} ai=${ais.length}`);

  // 7. 两名真人同住所选宿舍；每间宿舍最多 2 人；AI 未占满所有宿舍
  const sameDorm = humans.length === 2 && humans.every((p) => p.dormId === "dorm-1");
  const capacityOk = started?.dorms.every((d) => started.players.filter((p) => p.dormId === d.id).length <= 2);
  const hasEmptyDorm = started?.dorms.some((d) => !started.players.some((p) => p.dormId === d.id));
  ok("两名真人同住 dorm-1 且宿舍容量合法、AI 未占满所有宿舍", Boolean(sameDorm && capacityOk && hasEmptyDorm));

  // 8. 共享宿舍建造同步：A 在 dorm-1 建筑位 (7,2) 建墙，双方看到同一座建筑
  const aId = humans.find((p) => p.name === "阿明")?.id;
  a.send({ type: "build", kind: "wall", x: 7, y: 2 });
  const built = await waitFor(() => {
    const st = a.latest();
    return st?.dorms?.[0]?.buildings?.length === 1 ? st : undefined;
  });
  ok(
    "建造动作双端同步（同宿舍共享）",
    Boolean(built) && built.dorms[0].buildings[0].kind === "wall" && (await sameState(a, b)),
    built ? `dorm-1 buildings=${built.dorms[0].buildings.length}` : "timeout",
  );

  // 9. 跨宿舍建造被拒绝（dorm-2 建筑位 (16,2) 不属于阿明的宿舍）
  const errBefore = b.errors.length;
  b.send({ type: "build", kind: "wall", x: 16, y: 2 });
  const crossErr = await waitFor(() => b.errors.slice(errBefore).find((m) => m.includes("该位置不能建造")));
  ok("跨宿舍建造被服务端拒绝", Boolean(crossErr), crossErr ?? "");

  // 10. 地面奖励先到先得：A 领取 dorm-1 第一件未领取奖励
  const loot = built?.dorms?.[0]?.groundLoot?.find((l) => !l.claimedBy);
  ok("dorm-1 存在未领取的地面奖励", Boolean(loot), loot ? `${loot.kind}@(${loot.x},${loot.y})` : "none");
  if (loot) {
    a.send({ type: "pickup-loot", lootId: loot.id });
    const claimed = await waitFor(() => {
      const st = a.latest();
      const l = st?.dorms?.[0]?.groundLoot?.find((x) => x.id === loot.id);
      return l?.claimedBy === aId ? st : undefined;
    });
    const meA = claimed?.players.find((p) => p.id === aId);
    const synced = claimed
      ? await waitFor(() => {
          const lb = b.latest();
          const l = lb?.dorms?.[0]?.groundLoot?.find((x) => x.id === loot.id);
          return l?.claimedBy === aId;
        })
      : undefined;
    ok("地面奖励首领取并双端同步", Boolean(claimed && synced && meA?.pickupsThisWave === 1), claimed ? `pickups=${meA?.pickupsThisWave}` : "timeout");

    // 11. 同一奖励重复领取被拒绝
    const bErrBefore = b.errors.length;
    b.send({ type: "pickup-loot", lootId: loot.id });
    const dupErr = await waitFor(() => b.errors.slice(bErrBefore).find((m) => m.includes("已被其他玩家拾取")));
    ok("同一地面奖励重复领取被拒绝", Boolean(dupErr), dupErr ?? "");
  } else {
    ok("地面奖励首领取并双端同步", false, "无奖励可测");
    ok("同一地面奖励重复领取被拒绝", false, "无奖励可测");
  }

  // 12. alarm 走秒（观察 2.5 秒）
  const e0 = a.latest()?.elapsed ?? 0;
  await sleep(2500);
  const e1 = a.latest()?.elapsed ?? 0;
  ok("服务端 alarm 自动走秒", e1 > e0, `elapsed ${e0} → ${e1}`);

  // 13. A 断线
  a.close();
  await sleep(500);
  const seenOffline = await waitFor(() => b.latest()?.players?.some((p) => p.name === "阿明" && p.connected === false));
  ok("B 看到对方断线", Boolean(seenOffline));

  // 14. A 用同一 token 重连，身份与宿舍恢复
  const a2 = makeClient("A2");
  await a2.open(roomId, "阿明", tokenA);
  const reconnected = await waitFor(() => {
    const st = a2.latest();
    return st?.players?.length === 6 ? st : undefined;
  });
  const me = reconnected?.players.find((p) => p.token === tokenA);
  ok(
    "断线重连身份与宿舍恢复",
    Boolean(me && me.connected === true && me.dormId === "dorm-1" && reconnected?.players.length === 6),
    `token=${tokenA?.slice(0, 8)}… dorm=${me?.dormId}`,
  );
  ok("重连后状态一致", await sameState(a2, b));

  // 15. 全员断线后房间仍可查询
  a2.close();
  b.close();
  await sleep(400);
  const info1 = await (await fetch(`${BASE}/api/rooms/${roomId}`)).json();
  await sleep(2200);
  const info2 = await (await fetch(`${BASE}/api/rooms/${roomId}`)).json();
  ok("全员断线后房间仍可查询且未被破坏", info1.status === "playing" && info2.status === "playing", `status=${info2.status} wave=${info2.wave}`);

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error("测试脚本异常:", e);
  process.exit(1);
});
