/**
 * Node 22+。只对本地 Worker 执行，真实创建临时房间和 WebSocket 连接。
 * P3：入住、建造竞争、独立钱包、技能合击、跨波、双断续局、强化和补位。
 * --rescue：补位后不再扩建，等待真实破门，验证救援和床毁结算。
 * 私有席位协议 cg-v2，服务器在第二位真人加入时自动开始倒计时。
 */
import { reader } from "./replica.mjs";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const connections = new Set();
const args = process.argv.slice(2);
const checkRescue = args.includes("--rescue");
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

function join(name, seat, resume = false) {
  const url = new URL("/api/rooms/" + room + "/ws", base);
  url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("name", name);
  if (resume) url.searchParams.set("resume", "1");
  const decode = reader();
  url.searchParams.set("delta", "1");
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
      msg.state = decode(msg);
      if (msg.state) {
        client.state = msg.state;
        if (msg.state.status === "playing") client.firstGameState ??= msg.state;
        if (msg.state.dorms[0]?.bedLevel === 2) client.afterBed ??= msg.state;
      }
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

const dorm = s => s.dorms[0];
const humans = s => s.players.filter(p => !p.isAI);
const slot = { x: 31, y: 16 };
const tower = s => dorm(s).buildings.find(t => t.x === slot.x && t.y === slot.y);
const wallet = (s, c) => s.players.find(p => p.id === c.selfId)?.coins;

// 两个 WebSocket 连续发送，不等待其中任何一方的回包。成功顺序由真实 Worker 决定。
async function race(a, b, action, reason, title, accepted) {
  const clients = [a, b];
  const errors = new Map(clients.map(c => [c, c.errors.length]));
  const lost = c => c.errors.length === errors.get(c) + 1 && reason.test(c.errors.at(-1));
  for (const c of clients) c.send(action);
  await verify(title, () => clients.every(c => accepted(c.state)) &&
    clients.filter(lost).length === 1 && clients.some(c => c.errors.length === errors.get(c)));
  return lost(a) ? [b, a] : [a, b];
}

async function rescueAndFinish(replacement, b) {
  const clients = [replacement, b];
  const both = predicate => clients.every(c => !c.failed && predicate(c.state));
  // 补位后玩家顺序与床位顺序不同，贡献、技能和钱包均按床位核对。
  const initial = replacement.state;
  const stats = (s, p) => s.duo.team.stats[p.duoSeat];
  const offset = p => p.coins - stats(initial, p).income;
  const revive = { type: "revive" };
  await rejected(b, revive, /当前无法救援/, "无倒下搭档时不能消耗救援");
  await verify("猛鬼真实撞门，累计损失至少 20% 门耐久", () => both(s =>
    dorm(s).doorHp > 0 && dorm(s).doorHp <= dorm(s).doorMaxHp * 0.8), 65000);
  replacement.send({ type: "skill", skill: "guard" });
  await verify("补位方加固，维修贡献增加 20% 门耐久", () => both(s =>
    s.duo.team.guardUntil > s.elapsed &&
    s.duo.team.stats[0].repair === initial.duo.team.stats[0].repair + Math.ceil(dorm(s).doorMaxHp * 0.2)));

  await verify("破门触发 8 秒危机，床铺尚在，仍在对局", () => both(s =>
    dorm(s).doorHp === 0 && s.duo.team.crisisUntil === s.elapsed + 8 &&
    dorm(s).bedHp > 0 && s.status === "playing"), 140000);
  await verify("入侵者伤床，一人倒下离床，仍有两次救援", () => both(s =>
    s.status === "playing" && dorm(s).bedHp > 0 && dorm(s).bedHp < dorm(s).bedMaxHp &&
    s.players.filter(p => !p.alive && !p.inBed).length === 1 && s.duo.team.revives === 2), 60000);
  const helper = clients.find(c => c.me.alive);
  const fallen = clients.find(c => !c.me.alive);
  const seat = helper.me.duoSeat;
  await rejected(fallen, revive, /当前无法救援/, "倒下方不能自救");
  helper.send(revive);
  await verify("搭档救援消耗一次，双方回床，护床 5 秒且仅救援者记功", () => both(s =>
    s.duo.team.revives === 1 && s.players.every(p => p.alive && p.inBed) &&
    s.duo.team.bedShieldUntil === s.elapsed + 5 && s.duo.team.stats[seat].revives === 1 &&
    s.duo.team.stats[1 - seat].revives === 0));
  await rejected(helper, revive, /当前无法救援/, "重复救援被拒绝");
  await verify("床毁失守，双端同步结束", () => both(s => s.status === "ended" &&
    s.endReason === "bed-destroyed" && dorm(s).bedHp === 0 && dorm(s).status === "failed"), 115000);
  await verify("结算贡献一致，收入与钱包增量吻合，保留伤害、维修和救援", () => both(s => {
    const team = s.duo.team;
    return JSON.stringify(team.stats) === JSON.stringify(b.state.duo.team.stats) &&
      s.players.every(p => p.coins - stats(s, p).income === offset(initial.players.find(x => x.id === p.id))) &&
      team.stats.some(x => x.damage >= 180) && team.stats[0].repair > 0 &&
      team.revives === 1 && team.stats[seat].revives === 1 && team.stats[1 - seat].revives === 0;
  }));
}

async function run() {
  const positionals = args.filter(arg => arg !== "--rescue");
  check(positionals.length <= 1);
  base = new URL(positionals[0] ?? "http://127.0.0.1:8787");
  check(["127.0.0.1", "[::1]", "localhost"].includes(base.hostname));
  check(["http:", "https:"].includes(base.protocol) && !base.username && !base.password);
  step = "创建房间";
  room = (await api("/api/rooms", "POST")).roomId;
  await verify(step, () => /^[A-Z0-9]{5}$/.test(room));

  const seatA = randomUUID(), seatB = randomUUID();
  let a = join("A", seatA);
  await verify("房主接入", () => a.me?.connected);
  let b = join("B", seatB);
  const both = predicate => [a, b].every(c => c.state && !c.failed && predicate(c.state));
  const equal = () => both(s => isDeepStrictEqual(s, a.state));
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
  a = join("A", seatA, true);
  await verify("重连后重新倒计时，保留原有席位", () =>
    a.selfId === idA && both(s => s.countdown === 3));
  await verify("双端自动进入首波发育期，无需选房", () => both(s =>
    s.duo && s.status === "playing" && s.pickLeft === 0 && s.interLeft > 0 && s.ghosts.length === 0));
  const startDelay = performance.now() - rejoinedAt;
  await verify("新的倒计时满 3 秒才自动开局", () => startDelay >= 3000, 0);
  await verify("仅一间双人宿舍，无 AI、随机扩建和走廊奖励", () => both(s =>
    s.dorms.length === 1 && dorm(s).id === "duo" && s.players.length === 2 &&
    humans(s).length === 2 && !s.extraRooms?.length && s.groundLoot.length === 0));
  await verify("双人上床并分别占据一个床位", () => both(s =>
    dorm(s).bedPlaced && s.players.every(p => p.dormId === "duo" && p.inBed && p.y === 21.5) &&
    s.players.map(p => p.x).sort().join() === "32.5,33.5"));
  await verify("开局发育 8 秒，门床满耐久且双方各有 80 金币", () => [a, b].every(c => {
    const s = c.firstGameState, d = dorm(s);
    return s.elapsed === 0 && s.interLeft === 8 && d.doorHp > 0 && d.doorHp === d.doorMaxHp &&
      d.bedHp > 0 && d.bedHp === d.bedMaxHp && s.players.every(p => p.coins === 80);
  }));

  const build = { type: "build", kind: "turret", ...slot };
  await rejected(a, { type: "move", dx: 1, dy: 0 }, /不支持/, "上床后禁止移动");
  await rejected(a, { type: "pickup-loot", lootId: "missing" }, /不支持/, "禁止旧版手动拾取");
  await rejected(a, { type: "open-box", box: "normal" }, /不支持/, "禁止局内盲盒消费");
  await rejected(a, { ...build, x: 32, y: 15 }, /建筑位/, "拒绝在门上建造");
  await rejected(a, { ...build, x: 27, y: 6 }, /建筑位/, "拒绝在宿舍外建造");
  await rejected(a, { ...build, kind: "wall" }, /建筑不可用/, "拒绝旧版屏障");
  await rejected(a, { type: "upgrade-bed" }, /等级已变化/, "拒绝无预期等级的旧版升级指令");
  await verify("非法操作只回执给发送者，不影响金币、床位和建筑", () => b.errors.length === 0 &&
    both(s => dorm(s).buildings.length === 0 && s.players.every(p => p.inBed && p.coins === 80 + s.elapsed * 2)));

  const [builder, partner] = await race(a, b, build, /已有建筑/, "争用同一格只建一座塔，双方同步",
    s => dorm(s).buildings.length === 1 && tower(s)?.kind === "turret" && tower(s).level === 1);
  const towerId = tower(a.state).id;
  await rejected(partner, { type: "sell", ...slot }, /不支持/, "搭档不能用旧版指令卖掉共享炮塔");
  await verify("只从建造者钱包扣 80，另一方仍有完整余额", () => both(s =>
    wallet(s, builder) === s.elapsed * 2 && wallet(s, partner) === 80 + s.elapsed * 2));
  partner.send({ type: "upgrade-bed", expectedLevel: 1 });
  await verify("搭档出资升床，双方共享等级且余额相同", () => equal() && dorm(a.state).bedLevel === 2 &&
    a.me.coins === b.me.coins && a.afterBed.players.every(p => p.coins === a.afterBed.elapsed * 2));
  const afterBed = a.afterBed;
  await rejected(builder, { type: "upgrade-bed", expectedLevel: 2 }, /金币不足/, "独立校验升级余额");
  await verify("同躺双方每秒各入账 4 金币", () => both(s => s.elapsed > afterBed.elapsed &&
    s.players.every(p => p.coins === afterBed.players[0].coins + 4 * (s.elapsed - afterBed.elapsed))));
  await verify("首波小鬼自动来袭", () => both(s => s.interLeft === 0 && s.wave === 1 &&
    s.ghosts.some(g => g.summonKind === "imp" && g.targetDormId === "duo")), 12000);
  await verify("门前一级炮塔有效命中", () => both(s => s.ghosts.some(g => g.hp > 0 && g.hp < g.maxHp)), 15000);
  await verify("双方均可支付第一次炮塔升级", () => both(s => s.players.every(p => p.coins >= 80)), 25000);
  const [payer, other] = await race(a, b, { type: "upgrade-building", ...slot, expectedLevel: 1 },
    /等级已变化/, "两端同时升塔，同一等级只成功一次", s => tower(s)?.id === towerId && tower(s).level === 2);
  const earned = s => afterBed.players[0].coins + 4 * (s.elapsed - afterBed.elapsed);
  await verify("实际扣款 80，未成功的一方不扣款", () => both(s =>
    wallet(s, other) === earned(s) && wallet(s, payer) === earned(s) - 80));
  await verify("击退赏金自动分别到账，间歇继续发育", () => both(s => s.ghosts.length === 0 &&
    s.interLeft > 0 && s.status === "playing" && s.players.every(p =>
      p.coins > earned(s) - (p.id === payer.selfId ? 80 : 0))), 18000);

  await verify("确认建造者伤害与双方经济贡献", () => both(s =>
    s.duo.team.stats[builder.me.duoSeat].damage === 180 && s.duo.team.stats.every(x => x.income > 0)));
  await rejected(a, { type: "skill", skill: "rapid" }, /技能已变化/, "不能越权释放搭档技能");
  a.send({ type: "signal", kind: "combo" });
  await verify("一键信号到达对方", () => both(s => s.duo.team.signal?.kind === "combo"));
  a.send({ type: "skill", skill: "guard" });
  b.send({ type: "skill", skill: "rapid" });
  await verify("双人合击与冷却同步", () => equal() && a.state.duo.team.comboAt > 0);
  const comboAt = a.state.duo.team.comboAt;
  await rejected(b, { type: "skill", skill: "rapid" }, /冷却中/, "服务端拒绝冷却期间重复施法");

  a.ws.close();
  await verify("B 感知 A 掉线", () => b.state.players.find(p => p.id === idA)?.connected === false);
  a = join("A", seatA, true);
  await verify("宽限期内重连保留身份、床位和建筑", () =>
    a.me?.id === idA && a.me.connected && a.me.inBed && a.me.dormId === "duo" &&
    a.selfId === idA && tower(a.state)?.id === towerId && dorm(a.state).bedLevel === 2);
  await verify("重连后双端状态一致", equal);
  // 扣除自然收入后对比离线前后的余额，避免与断开握手期间的最后一帧竞争。
  const balances = s => s.players.map(p => p.coins - 4 * s.elapsed);
  const before = b.state;
  const closedAt = performance.now();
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
  const maxPaused = before.elapsed + Math.ceil((performance.now() - closedAt) / 1000);
  await sleep(2400);
  b = join("B", seatB, true);
  await verify("全离线期间暂停，原席位恢复同一对局", () =>
    b.selfId === idB && b.me?.inBed && b.firstGameState.elapsed >= before.elapsed &&
    b.firstGameState.elapsed <= maxPaused && tower(b.state)?.id === towerId);
  a = join("A", seatA, true);
  await verify("两人恢复后身份、金币、床和炮塔均保留", () => equal() && a.selfId === idA &&
    a.state.players.every(p => p.connected && p.inBed) && balances(a.state).join() === balances(before).join() &&
    dorm(a.state).bedLevel === 2 && tower(a.state)?.level === 2);
  await verify("双断重连仍有技能与合击冷却", () => both(s => s.duo.team.comboAt === comboAt &&
    s.duo.team.readyAt.guard > s.elapsed && s.duo.team.comboReadyAt > s.elapsed));
  const resumed = b.state.elapsed;
  await verify("重连后 alarm 恢复推进", () => both(s => s.elapsed > resumed));
  await verify("连续第二波主猛鬼登场，床、塔和钱包未重置", () => both(s =>
    s.wave === 2 && s.status === "playing" && s.ghosts.some(g => g.id === "boss") &&
    tower(s)?.id === towerId && tower(s).level === 2 && dorm(s).bedLevel === 2 &&
    balances(s).join() === balances(before).join()), 40000);
  const offer = a.state.duo.team.offer;
  // 避开随机额外射击及锁血，减少等待自然破门的时间波动。
  const boon = checkRescue ? offer.choices.find(x => x !== "double" && x !== "lastStand") : offer.choices[0];
  const pick = { type: "pick-boon", wave: offer.wave, boon };
  await rejected(b, pick, /搭档/, "三选一拒绝未轮到的搭档");
  a.send(pick);
  await verify("双方收到同一个免费强化", () => both(s => !s.duo.team.offer &&
    s.duo.team.picks[0]?.boon === pick.boon && s.duo.team.picks[0].seat === 0));
  await rejected(a, pick, /已结束/, "重复点选不能叠加强化");
  a.send({ type: "leave" });
  await verify("主动退出立即释放席位", () => humans(b.state).length === 1);
  const replacement = join("C", randomUUID());
  await verify("原房间补入新搭档，自动同床并共享防线", () => replacement.me?.connected &&
    replacement.selfId !== idA && humans(b.state).length === 2 && replacement.me.inBed &&
    replacement.me.dormId === "duo" && tower(replacement.state)?.id === towerId);
  await verify("补位继承原床位、合击记录及队伍强化", () => replacement.me.duoSeat === 0 &&
    replacement.state.duo.team.comboAt === comboAt && replacement.state.duo.team.picks[0]?.boon === pick.boon);
  if (checkRescue) await rescueAndFinish(replacement, b);
  replacement.send({ type: "leave" });
  b.send({ type: "leave" });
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
