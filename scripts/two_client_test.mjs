/**
 * 双客户端联机冒烟测试：针对 wrangler dev（本地 Miniflare）或线上 Worker。
 * 用法：node scripts/two_client_test.mjs [BASE_URL]
 * 验证：创建房间 → 双人加入 → 选同一宿舍 → 第三人拒绝 → 开局(2 真人+4 AI) →
 *       出生点/床铺耐久 → 移动意图服务端积分与双端同步 → 碰撞边界 →
 *       共享宿舍建造同步 → 跨宿舍拒绝 → 距离过远拾取拒绝 → 走到奖励旁拾取/重复拒绝 →
 *       距离床边过远上床拒绝 → 走到床边/上床吸附 → 上床后锁定本关（移动拒绝、位置冻结、仍可建造升级）→
 *       断线 → 重连恢复（含上床状态）→ alarm 走秒。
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

/* ---------------- 玩家移动辅助（仅测试脚本使用，位置仍由服务端权威结算） ---------------- */
/** dorm-1 的可行走区域：内部 7×5（1..7 × 1..5，除床铺 (1,3)(2,3)）+ 房门 (8,3) + 走廊 x=9..14 */
const DORM1_BED = [
  { x: 1, y: 3 },
  { x: 2, y: 3 },
];
function walkable1(x, y) {
  if (x >= 9 && x <= 14 && y >= 0 && y <= 18) return true;
  if (x === 8 && y === 3) return true;
  if (x >= 1 && x <= 7 && y >= 1 && y <= 5) {
    return !DORM1_BED.some((b) => b.x === x && b.y === y);
  }
  return false;
}
function nextStep(from, to) {
  const key = (c) => `${c.x},${c.y}`;
  const queue = [from];
  const prev = new Map([[key(from), null]]);
  while (queue.length) {
    const cur = queue.shift();
    if (cur.x === to.x && cur.y === to.y) break;
    for (const [dx, dy] of [
      [0, -1],
      [0, 1],
      [-1, 0],
      [1, 0],
    ]) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!walkable1(nx, ny)) continue;
      const k = `${nx},${ny}`;
      if (prev.has(k)) continue;
      prev.set(k, cur);
      queue.push({ x: nx, y: ny });
    }
  }
  if (!prev.has(key(to))) return null;
  const path = [];
  let node = to;
  while (node) {
    path.push(node);
    node = prev.get(key(node));
  }
  path.reverse();
  return path[1] ?? to;
}
function playerOf(client, name) {
  return client.latest()?.players?.find((p) => p.name === name);
}
/** 通过持续发送方向意图走到目标格（逐格寻路，位置完全由服务端积分） */
async function walkToCell(client, name, target, timeout = 7000) {
  const start = Date.now();
  let last = { x: 0, y: 0, t: 0 };
  while (Date.now() - start < timeout) {
    const p = playerOf(client, name);
    if (!p || typeof p.x !== "number") return false;
    const cx = Math.floor(p.x);
    const cy = Math.floor(p.y);
    if (cx === target.x && cy === target.y) {
      client.send({ type: "move", dx: 0, dy: 0 });
      await sleep(160);
      return true;
    }
    const step = nextStep({ x: cx, y: cy }, target);
    if (!step) return false;
    let dx = step.x + 0.5 - p.x;
    let dy = step.y + 0.5 - p.y;
    const len = Math.hypot(dx, dy);
    if (len > 0.05) {
      dx /= len;
      dy /= len;
    }
    const now = Date.now();
    if (now - last.t >= 70 || Math.abs(dx - last.x) > 0.01 || Math.abs(dy - last.y) > 0.01) {
      client.send({ type: "move", dx, dy });
      last = { x: dx, y: dy, t: now };
    }
    await sleep(45);
  }
  client.send({ type: "move", dx: 0, dy: 0 });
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

  // 7b. 出生点与床铺基础耐久（服务端权威下发）
  const allHaveCoords = Boolean(started?.players.every((p) => typeof p.x === "number" && typeof p.y === "number"));
  const humansNotInBed = Boolean(started?.players.filter((p) => !p.isAI).every((p) => p.inBed === false));
  const humanCells = humans.map((p) => `${Math.floor(p.x)},${Math.floor(p.y)}`);
  const humansDistinct = new Set(humanCells).size === humanCells.length;
  const spawnInOwnDorm = humans.every((p) => p.x >= 1 && p.x < 8 && p.y >= 1 && p.y < 6);
  ok(
    "开局出生点合法（含 AI 坐标、真人未上床、同宿舍不重叠）",
    Boolean(allHaveCoords && humansNotInBed && humansDistinct && spawnInOwnDorm),
    `humans@${humanCells.join(" ")}`,
  );
  const bedBase = Boolean(started?.dorms.every((d) => d.bedHp === d.bedMaxHp && d.bedHp > 0));
  ok(
    "开局每间宿舍床铺拥有基础耐久",
    bedBase,
    started ? `dorm-1 床 ${started.dorms[0].bedHp}/${started.dorms[0].bedMaxHp}` : "",
  );

  // 7c. 移动同步：A 持续按右方向意图约 0.45 秒，位置由服务端积分并同步给 B
  const pos0 = playerOf(a, "阿明");
  const moveStart = Date.now();
  let moveTick = 0;
  while (Date.now() - moveStart < 450) {
    a.send({ type: "move", dx: 1, dy: 0 });
    moveTick++;
    await sleep(90);
  }
  a.send({ type: "move", dx: 0, dy: 0 });
  await sleep(200);
  const pos1 = playerOf(a, "阿明");
  const movedDx = pos1.x - pos0.x;
  const bSeesA = await waitFor(() => {
    const pa = playerOf(b, "阿明");
    return pa && Math.abs(pa.x - pos1.x) < 0.02 && Math.abs(pa.y - pos1.y) < 0.02 ? pa : undefined;
  });
  ok(
    "移动意图由服务端积分（约 4 格/秒）并双端同步",
    Boolean(movedDx > 1.0 && movedDx < 3.4 && Math.abs(pos1.y - pos0.y) < 0.05 && bSeesA),
    `x ${pos0.x.toFixed(2)} → ${pos1.x.toFixed(2)}（${moveTick} 次方向意图），B 同步=${Boolean(bSeesA)}`,
  );

  // 7d. 碰撞边界：A 在宿舍内持续向上走 0.8 秒，应被上方墙体挡住（y 不会越过 1.0）
  for (let i = 0; i < 8; i++) {
    a.send({ type: "move", dx: 0, dy: -1 });
    await sleep(90);
  }
  a.send({ type: "move", dx: 0, dy: 0 });
  await sleep(200);
  const posWall = playerOf(a, "阿明");
  ok(
    "移动碰撞：撞到宿舍上墙被阻挡（不会穿墙）",
    Boolean(posWall.y >= 1.0 && posWall.y < 1.9 && Math.abs(posWall.x - pos1.x) < 0.05),
    `停在上墙边 y=${posWall.y.toFixed(2)}（格 ${Math.floor(posWall.x)},${Math.floor(posWall.y)}）`,
  );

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

  // 10. 地面奖励：距离过远被拒绝 → A 走到奖励旁拾取 → 双端同步
  const loot = built?.dorms?.[0]?.groundLoot?.find((l) => !l.claimedBy);
  ok("dorm-1 存在未领取的地面奖励", Boolean(loot), loot ? `${loot.kind}@(${loot.x},${loot.y})` : "none");
  if (loot) {
    const before = playerOf(a, "阿明");
    const distBefore = Math.hypot(before.x - (loot.x + 0.5), before.y - (loot.y + 0.5));
    if (distBefore > 1.5) {
      const e0 = a.errors.length;
      a.send({ type: "pickup-loot", lootId: loot.id });
      const farErr = await waitFor(() => a.errors.slice(e0).find((m) => m.includes("距离太远")));
      ok("距离过远时拾取被服务端拒绝（真实位置拾取）", Boolean(farErr), farErr ?? `距离 ${distBefore.toFixed(2)} 格`);
    } else {
      ok("距离过远时拾取被服务端拒绝（真实位置拾取）", true, "SKIP：奖励恰好就在身边");
    }
    // A 逐格寻路走到奖励所在格（移动仍由服务端积分）
    let arrived = await walkToCell(a, "阿明", { x: loot.x, y: loot.y });
    for (let attempt = 0; attempt < 2 && arrived; attempt++) {
      const cur = playerOf(a, "阿明");
      if (Math.hypot(cur.x - (loot.x + 0.5), cur.y - (loot.y + 0.5)) <= 1.2) break;
      arrived = await walkToCell(a, "阿明", { x: loot.x, y: loot.y });
    }
    const atLoot = playerOf(a, "阿明");
    const distAt = Math.hypot(atLoot.x - (loot.x + 0.5), atLoot.y - (loot.y + 0.5));
    ok("走到奖励旁（服务端坐标靠近奖励）", Boolean(arrived && distAt <= 1.5), `距离 ${distAt.toFixed(2)} 格 @(${atLoot.x.toFixed(2)},${atLoot.y.toFixed(2)})`);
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
    ok("走到奖励旁后拾取成功并双端同步", Boolean(claimed && synced && meA?.pickupsThisWave === 1), claimed ? `pickups=${meA?.pickupsThisWave}` : "timeout");

    // 11. 同一奖励重复领取被拒绝
    const bErrBefore = b.errors.length;
    b.send({ type: "pickup-loot", lootId: loot.id });
    const dupErr = await waitFor(() => b.errors.slice(bErrBefore).find((m) => m.includes("已被其他玩家拾取")));
    ok("同一地面奖励重复领取被拒绝", Boolean(dupErr), dupErr ?? "");
  } else {
    ok("距离过远时拾取被服务端拒绝（真实位置拾取）", false, "无奖励可测");
    ok("走到奖励旁（服务端坐标靠近奖励）", false, "无奖励可测");
    ok("走到奖励旁后拾取成功并双端同步", false, "无奖励可测");
    ok("同一地面奖励重复领取被拒绝", false, "无奖励可测");
  }

  // 11b. 上床交互：距离太远被拒绝 → 走到床边 → 上床锁定本关 → 不能移动 → 仍可建造/升级
  {
    const e0 = a.errors.length;
    a.send({ type: "bed" });
    const farBedErr = await waitFor(() => a.errors.slice(e0).find((m) => m.includes("请先走到床边")));
    const pNow = playerOf(a, "阿明");
    const nearBedNow = DORM1_BED.some((b) => Math.hypot(pNow.x - (b.x + 0.5), pNow.y - (b.y + 0.5)) <= 1.5);
    if (!nearBedNow) ok("距离床边太远时上床被拒绝", Boolean(farBedErr), farBedErr ?? "");
    else ok("距离床边太远时上床被拒绝", true, "SKIP：当前位置已在床边");

    // 走到床铺旁的空地 (2,2)（到床格中心 (2.5,3.5) 距离 1.0）
    const walked = await walkToCell(a, "阿明", { x: 2, y: 2 });
    const nearP = playerOf(a, "阿明");
    const bedDist = Math.min(...DORM1_BED.map((b) => Math.hypot(nearP.x - (b.x + 0.5), nearP.y - (b.y + 0.5))));
    ok("走到床边（距最近床格中心 ≤ 1.5 格）", Boolean(walked && bedDist <= 1.5), `距离 ${bedDist.toFixed(2)} 格 @(${nearP.x.toFixed(2)},${nearP.y.toFixed(2)})`);

    a.send({ type: "bed" });
    const inBedState = await waitFor(() => {
      const pa = playerOf(a, "阿明");
      return pa?.inBed === true ? a.latest() : undefined;
    });
    const meBed = inBedState?.players.find((p) => p.id === aId);
    const snapped = meBed && DORM1_BED.some((b) => Math.abs(meBed.x - (b.x + 0.5)) < 1e-6 && Math.abs(meBed.y - (b.y + 0.5)) < 1e-6);
    const bSeesBed = await waitFor(() => playerOf(b, "阿明")?.inBed === true);
    ok(
      "走到床边后上床（吸附床格中心、双端同步）",
      Boolean(inBedState && snapped && bSeesBed),
      meBed ? `inBed=${meBed.inBed} @(${meBed.x},${meBed.y})` : "timeout",
    );

    // 上床后移动意图被拒绝
    const e1 = a.errors.length;
    a.send({ type: "move", dx: 1, dy: 0 });
    const bedMoveErr = await waitFor(() => a.errors.slice(e1).find((m) => m.includes("已上床")));
    ok("上床后移动被服务端拒绝", Boolean(bedMoveErr), bedMoveErr ?? "");

    // 上床后位置冻结（经过 1.3 秒 tick 仍不变）
    const frozenBefore = { ...playerOf(a, "阿明") };
    const elapsedBefore = a.latest().elapsed;
    await sleep(1400);
    const frozenAfter = { ...playerOf(a, "阿明") };
    const elapsedAfter = a.latest().elapsed;
    ok(
      "上床后本关内位置锁定（tick 不推进、走秒正常）",
      frozenBefore.x === frozenAfter.x && frozenBefore.y === frozenAfter.y && frozenAfter.inBed === true && elapsedAfter > elapsedBefore,
      `(${frozenBefore.x},${frozenBefore.y}) 不变，elapsed ${elapsedBefore} → ${elapsedAfter}`,
    );

    // 上床后仍可用界面操作：升级床铺 → 拆除旧建筑 → 在 (6,2) 新建炮塔（金币 300-90-150+45=105 ≥ 80）
    const bedLvBefore = a.latest().dorms[0].bedLevel;
    const bldBefore = a.latest().dorms[0].buildings.length;
    a.send({ type: "upgrade-bed" });
    const upgraded = await waitFor(() => {
      const st = a.latest();
      return st.dorms[0].bedLevel === bedLvBefore + 1 ? st : undefined;
    });
    ok(
      "上床后仍可升级床铺（界面操作不受影响）",
      Boolean(upgraded && upgraded.dorms[0].bedMaxHp > 400),
      upgraded ? `bedLv=${upgraded.dorms[0].bedLevel} bedMaxHp=${upgraded.dorms[0].bedMaxHp}` : "timeout",
    );
    a.send({ type: "sell", x: 7, y: 2 });
    const sold = await waitFor(() => {
      const st = a.latest();
      return st.dorms[0].buildings.length === bldBefore - 1 ? st : undefined;
    });
    a.send({ type: "build", kind: "turret", x: 6, y: 2 });
    const builtInBed = await waitFor(() => {
      const st = a.latest();
      return st.dorms[0].buildings.length === bldBefore && st.dorms[0].buildings.some((b) => b.kind === "turret" && b.x === 6 && b.y === 2)
        ? st
        : undefined;
    });
    ok(
      "上床后仍可拆除并建造新建筑（界面操作不受影响）",
      Boolean(sold && builtInBed),
      builtInBed ? `buildings=${builtInBed.dorms[0].buildings.map((b) => `${b.kind}@${b.x},${b.y}`).join(" ")}` : "timeout",
    );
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
    "断线重连身份、宿舍与上床状态恢复",
    Boolean(
      me &&
        me.connected === true &&
        me.dormId === "dorm-1" &&
        reconnected?.players.length === 6 &&
        me.inBed === true &&
        typeof me.x === "number" &&
        typeof me.y === "number",
    ),
    `token=${tokenA?.slice(0, 8)}… dorm=${me?.dormId} inBed=${me?.inBed} @(${me?.x},${me?.y})`,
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
