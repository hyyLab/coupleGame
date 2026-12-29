/**
 * Node 22+。只对本地 Worker 执行，真实创建临时房间和 WebSocket 连接。
 * 规则基线 v1：从走廊走进 302 宿舍，领取公共奖励，在床边上床再建造。
 * 私有席位协议 cg-v2，服务器在第二位真人加入时自动开始倒计时。
 */
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const connections = new Set();
let passed = 0;
let step = "校验本地地址";
let base, room;

class CheckFailure extends Error {}
function check(condition) {
  if (!condition) throw new CheckFailure(step);
}

async function waitUntil(predicate, timeout = 5000) {
  const deadline = performance.now() + timeout;
  while (!predicate()) {
    check(performance.now() < deadline);
    await sleep(25);
  }
}

async function verify(title, predicate, timeout) {
  step = title;
  await waitUntil(predicate, timeout);
  passed++;
  console.log("PASS ", title);
}

async function api(path, method = "GET") {
  const response = await fetch(new URL(path, base), {
    method, redirect: "error", signal: AbortSignal.timeout(5000),
  });
  check(response.ok);
  return response.json();
}

function join(name, seat) {
  const url = new URL("/api/rooms/" + room + "/ws", base);
  url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("name", name);
  const ws = new WebSocket(url, ["cg-v2", "seat." + seat]);
  connections.add(ws);
  const client = {
    ws, name, errors: [], state: null, selfId: null, failed: false, opened: false,
    send(action) { ws.send(JSON.stringify(action)); },
    get me() { return this.state?.players.find(p => !p.isAI && p.name === name); },
  };
  ws.onopen = () => { client.opened = true; };
  ws.onerror = () => { client.failed = true; };
  ws.onclose = () => { connections.delete(ws); };
  ws.onmessage = ({ data }) => {
    if (data === "pong") return;
    try {
      const msg = JSON.parse(data);
      if (msg.type === "state") client.state = msg.state;
      if (msg.type === "welcome") client.selfId = msg.selfId;
      if (msg.type === "error") client.errors.push(msg.message);
    } catch {
      client.failed = true;
    }
  };
  return client;
}

async function rejected(client, action, reason, title) {
  step = title;
  const count = client.errors.length;
  client.send(action);
  await verify(title, () => client.errors.length === count + 1 && reason.test(client.errors[count]));
}

const dorm = state => state.dorms.find(d => d.id === "dorm-6");
const humans = state => state.players.filter(p => !p.isAI);
const distance = (p, cell) => Math.hypot(p.x - cell.x - 0.5, p.y - cell.y - 0.5);
const moveTo = ({ x, y }) => ({ type: "move-to", x, y });
const bedEdge = { x: 39, y: 45 };
// 门内 (36,44) 距床中心仅 √2 格，仍在 1.5 格交互范围内。
const entryTile = { x: 36, y: 43 };

async function run() {
  base = new URL(process.argv[2] || "http://127.0.0.1:8787");
  check(["127.0.0.1", "[::1]", "localhost"].includes(base.hostname));
  check(["http:", "https:"].includes(base.protocol) && !base.username && !base.password);
  step = "创建房间";
  room = (await api("/api/rooms", "POST")).roomId;
  await verify(step, () => /^[A-Z0-9]{5}$/.test(room));

  const seatA = randomUUID(), seatB = randomUUID();
  let a = join("A", seatA);
  await verify("房主接入", () => a.me?.connected);
  const b = join("B", seatB);
  const both = predicate => [a, b].every(c => c.state && !c.failed && predicate(c.state));
  const equal = () => both(s => JSON.stringify(s) === JSON.stringify(a.state));
  await verify("双端加入同一大厅，状态一致", () => equal() && humans(a.state).length === 2);
  const idA = a.me.id, idB = b.me.id;
  await verify("双人席位独立", () => idA && idB && idA !== idB);
  await verify("私发身份，广播不含重连凭据或内部随机数", () =>
    a.selfId === idA && b.selfId === idB && both(s => !("rngState" in s) &&
      s.players.every(p => !("token" in p) && !("lastSeen" in p))));
  await verify("第二位真人加入即启动 3 秒倒计时", () => both(s => s.countdown === 3));
  const third = join("C", randomUUID());
  await verify("房满拒绝第三个连接", () => third.failed && !third.opened && !third.state);
  await rejected(a, { type: "start" }, /倒计时/, "无法直接跳过倒计时");
  a.ws.close();
  await verify("倒计时掉线时取消开局", () => b.state.countdown === 0 &&
    !b.state.players.find(p => p.id === idA).connected);
  await sleep(3200);
  await verify("掉线超过原定开局时间仍在大厅", () => b.state.status === "lobby" && b.state.countdown === 0);
  const rejoinedAt = performance.now();
  a = join("A", seatA);
  await verify("重连后重新倒计时，保留原有席位", () =>
    a.selfId === idA && both(s => s.countdown === 3));
  await verify("双端进入走廊准备阶段", () => both(s =>
    s.status === "playing" && s.pickLeft > 0 && s.ghosts.length === 0 &&
    humans(s).length === 2 && s.players.filter(p => p.isAI).length === 4 &&
    humans(s).every(p => !p.dormId && !p.inBed && p.y >= 46 && p.x >= 30 && p.x < 32)));
  const startDelay = performance.now() - rejoinedAt;
  await verify("新的倒计时满 3 秒才自动开局", () => startDelay >= 3000, 0);
  await verify("宿舍耐久、随机扩建和走廊奖励正常初始化", () => both(s =>
    s.dorms.length >= 8 && s.dorms.every(d => d.bedHp === 120 && d.doorHp === 1000) &&
    s.groundLoot.length > 0));

  const build = { type: "build", kind: "turret", x: 36, y: 44 };
  await rejected(a, build, /进入宿舍/, "走廊不能建造");
  const startX = a.me.x;
  a.send({ type: "move", dx: 1, dy: 0 });
  await verify("方向移动经服务端积分并同步", () => both(s => s.players.find(p => p.id === idA).x > startX + 0.3));
  // 302 西墙 x=35，开口仅在 y=44。沿 y=46 向右撞墙。
  await verify("抵达 302 西墙", () => a.me.x > 34.8);
  const before = a.state.elapsed;
  await verify("持续推墙仍未穿墙", () => both(s =>
    s.elapsed > before && s.players.find(p => p.id === idA).x < 35));
  for (const c of [a, b]) c.send(moveTo(entryTile));
  await verify("走进同一宿舍，双端铺床且不超员", () => both(s =>
    humans(s).every(p => p.dormId === "dorm-6" && distance(p, entryTile) < 0.25) &&
    dorm(s).bedPlaced && s.players.filter(p => p.dormId === "dorm-6").length === 2));
  await rejected(a, { type: "bed" }, /床边/, "离床太远不能上床");
  await rejected(a, build, /上床/, "入住但未上床时不能建造");

  // 只选未领取的实际掉落。若 AI 先到则换目标，不把跳过计作通过。
  const nearestLoot = () => a.state.groundLoot.filter(l => !l.claimedBy)
    .sort((x, y) => distance(a.me, x) - distance(a.me, y))[0];
  const lootById = (s, id) => s.groundLoot.find(l => l.id === id);
  step = "寻找走廊奖励";
  let target = nearestLoot();
  check(target);
  await rejected(a, { type: "pickup-loot", lootId: target.id }, /距离太远/, "服务端校验拾取距离");
  step = "走到尚未被 AI 领取的奖励旁";
  const deadline = performance.now() + 16000;
  while (true) {
    check(target && performance.now() < deadline);
    a.send(moveTo(target));
    await waitUntil(() => lootById(a.state, target.id)?.claimedBy || distance(a.me, target) <= 1.1, deadline - performance.now());
    if (!lootById(a.state, target.id)?.claimedBy) break;
    target = nearestLoot();
  }
  await verify(step, () => distance(a.me, target) <= 1.5);
  const pickup = { type: "pickup-loot", lootId: target.id };
  a.send(pickup);
  await verify("拾取与额度双端同步", () => both(s =>
    lootById(s, target.id)?.claimedBy === idA && s.players.find(p => p.id === idA).pickupsThisWave === 1));
  await rejected(a, pickup, /已被/, "拒绝重复拾取");

  for (const c of [a, b]) c.send(moveTo(bedEdge));
  await verify("两人抵达 302 床边", () => both(s => humans(s).every(p =>
    p.dormId === "dorm-6" && distance(p, bedEdge) < 0.25)), 16000);
  for (const c of [a, b]) c.send({ type: "bed" });
  await verify("双人上床并吸附床格", () => both(s => humans(s).every(p =>
    p.inBed && [37.5, 38.5].includes(p.x) && p.y === 45.5)));
  const atBed = a.state.elapsed;
  await rejected(a, { type: "move", dx: 1, dy: 0 }, /不能再移动/, "上床后禁止移动");
  await verify("时间推进且床位锁定", () => both(s => s.elapsed > atBed &&
    humans(s).every(p => p.inBed && p.y === 45.5)));
  await rejected(a, { ...build, x: 27, y: 6 }, /自己房间/, "拒绝跨宿舍建造");
  await verify("非法操作错误只回给发送者", () => b.errors.length === 0);

  // 免费塔奖励可能已占据门前，在门附近选实际空位。
  build.y = [44, 43, 45, 42, 46].find(y =>
    !dorm(a.state).buildings.some(t => t.x === build.x && t.y === y));
  const tower = s => dorm(s).buildings.find(t => t.x === build.x && t.y === build.y);
  a.send(build);
  await verify("A 建造炮塔，B 同步看到", () => both(s => tower(s)?.kind === "turret"));
  await rejected(a, build, /已有建筑/, "拒绝重复占位");
  b.send({ type: "sell", x: build.x, y: build.y });
  await verify("B 拆除同一座塔，A 同步看到", () => both(s => !tower(s)));
  b.send(build);
  await verify("B 在空位重建", () => both(s => tower(s)?.level === 1));
  a.send({ type: "upgrade-bed" });
  await verify("A 升床，双方共享等级", () => both(s => dorm(s).bedLevel === 2));

  a.ws.close();
  await verify("B 感知 A 掉线", () => b.state.players.find(p => p.id === idA)?.connected === false);
  a = join("A", seatA);
  await verify("宽限期内重连保留身份、床位和建筑", () =>
    a.me?.id === idA && a.me.connected && a.me.inBed && a.me.dormId === "dorm-6" &&
    a.selfId === idA && tower(a.state)?.level === 1 && dorm(a.state).bedLevel === 2);
  await verify("重连后双端状态一致", equal);

  a.ws.close();
  b.ws.close();
  step = "全员离线，查询房间仍在对局中";
  // 本地代理的关闭握手可能滞后。以 DO 记录的离线状态为准。
  const offlineDeadline = performance.now() + 8000;
  let info;
  do {
    await sleep(150);
    info = await api("/api/rooms/" + room);
    check(performance.now() < offlineDeadline);
  } while (humans(info).some(p => p.connected));
  await verify(step, () => info.status === "playing" && humans(info).length === 2);
  await sleep(1200);
  const reconnect = join("B", seatB);
  await verify("全离线后可恢复同一对局", () => reconnect.me?.id === idB && reconnect.me.inBed && tower(reconnect.state)?.level === 1);
  const resumed = reconnect.state.elapsed;
  await verify("重连后 alarm 恢复推进", () => reconnect.state.elapsed > resumed);
  const again = join("A", seatA);
  await verify("两名真人均已恢复", () => again.selfId === idA && humans(reconnect.state).every(p => p.connected));
  again.send({ type: "leave" });
  await verify("主动退出立即释放席位", () => humans(reconnect.state).length === 1);
  const replacement = join("C", randomUUID());
  await verify("原房间可立即补入新搭档", () => replacement.me?.connected &&
    replacement.selfId !== idA && humans(reconnect.state).length === 2);
  replacement.send({ type: "leave" });
  reconnect.send({ type: "leave" });
}

try {
  await run();
  console.log(passed + "/" + passed + " 项通过");
} catch (e) {
  // 不输出错误对象、WebSocket URL、消息正文或状态快照。
  console.error("FAIL ", step, e instanceof CheckFailure ? "（条件未满足）" : "（运行错误）");
  console.error("已通过 " + passed + " 项，后续检查未执行");
  process.exitCode = 1;
} finally {
  for (const socket of connections) socket.close();
}
