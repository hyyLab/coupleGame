/**
 * node scripts/lobby_test.mjs [http://127.0.0.1:8787] [--screenshots] [--timeout] [--rescue]
 * 在同一 Edge 浏览器上下文中用两个标签页验证联机和双人宿舍。仅连接本机。
 * --classic 使用本地 scripts/classic-worker.ts 生成的旧存档。
 * --night 真人时钟守满 420 秒，再进入无尽第 9、10、11 波。
 * --timeout 额外等待第二波的免费强化以及真人队列的服务端超时。
 * --loot 真实开四盒、搬塔、施放和进化镜子。与 --rescue 组合可继续到结算和重开。
 * --rescue 选择强化后不建塔，等真实破门，操作救援并核对床毁结算。
 */
import { probe } from "./stress.mjs";
import { reader } from "./replica.mjs";
import { chromium } from "playwright-core";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const screenshots = args.includes("--screenshots");
const checkRescue = args.includes("--rescue");
const checkClassic = args.includes("--classic");
const checkLoot = args.includes("--loot");
const checkNight = args.includes("--night");
const checkTimeout = args.includes("--timeout");
let step = "检查本地地址";
let passed = 0;
function check(condition) {
  if (!condition) throw new Error(step);
}
function pass() {
  console.log("PASS ", step);
  passed++;
}

function localOrigin() {
  const positionals = args.filter(arg => !["--screenshots", "--timeout", "--rescue", "--night", "--classic", "--loot"].includes(arg));
  const u = new URL(positionals[0] ?? "http://127.0.0.1:8787");
  check(positionals.length <= 1 && ["http:", "https:"].includes(u.protocol)
    && ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname)
    && !u.username && !u.password && !u.search && !u.hash && u.pathname === "/");
  return u.origin;
}

async function until(predicate, timeout = 15000) {
  const deadline = performance.now() + timeout;
  while (!predicate()) {
    check(performance.now() < deadline);
    await sleep(50);
  }
}

async function capture(page, name) {
  if (screenshots) await page.screenshot({ path: ".wrangler/screenshots/" + name + ".png", fullPage: true });
}

async function tab(context) {
  const page = await context.newPage();
  if (checkClassic) await probe(page);
  const c = {
    page, waiting: 0, welcomes: 0, errors: 0, countdown: new Set(),
    button: name => page.getByRole("button", { name }),
    canvas: page.locator(".game-stage canvas"),
  };
  page.on("pageerror", () => { c.errors++; });
  page.on("websocket", socket => {
    const decode = reader();
    const url = new URL(socket.url());
    if (url.pathname !== "/api/match" && !url.pathname.startsWith("/api/rooms/")) return;
    if (url.searchParams.has("token") || url.searchParams.has("seat")) c.errors++;
    socket.on("framereceived", ({ payload }) => {
      if (payload === "pong") return;
      let packet;
      try { packet = JSON.parse(payload.toString()); } catch { c.errors++; return; }
      if (packet.type === "error") c.errors++;
      if (packet.type === "waiting") c.waiting++;
      if (packet.type === "timeout") c.timedOut = true;
      if (packet.type === "matched") c.matchedRoom = packet.roomId;
      if (packet.type === "welcome") {
        c.welcomes++;
        c.selfId = packet.selfId;
      }
      let state;
      try { state = decode(packet); } catch { c.errors++; return; }
      if (state) {
        c.snapshot = state;
        c.room = state.roomId;
        c.status = state.status;
        c.matched = state.matched;
        c.humans = state.players.filter(p => !p.isAI);
        c.stateWelcome = c.welcomes;
        c.seat = c.humans.find(p => p.id === c.selfId)?.duoSeat;
        c.team = state.duo?.team;
        c.elapsed = state.elapsed;
        c.endReason = state.endReason;
        if (c.doorHp > 0 && state.dorms[0].doorHp === 0) c.breachedAt = state.elapsed;
        c.doorHp = state.dorms[0].doorHp;
        c.bedHp = state.dorms[0].bedHp;
        c.inDorm = state.duo && state.players.length === 2 && state.dorms.length === 1 &&
          state.players.every(p => p.inBed && p.dormId === state.dorms[0].id && Number.isInteger(p.coins));
        c.bedLevel = state.dorms[0].bedLevel;
        if (state.countdown > 0) c.countdown.add(state.countdown);
        if ("rngState" in state || state.players.some(p => "token" in p || "lastSeen" in p)) c.errors++;
      }
    });
  });
  return c;
}

async function hallClick(c, x, y) {
  const position = await c.canvas.evaluate((canvas, [dx, dy]) => {
    const r = canvas.getBoundingClientRect();
    return { x: r.width * (.5 + dx / canvas.width), y: r.height * (.5 + dy / canvas.height) };
  }, [x - 320, y - 180]);
  await c.canvas.click({ position });
}

async function verifyGame(a, b, matched, restart = false) {
  const both = [a, b];
  const previous = step;
  step = "双端看到同一走廊，两套实物和保底大房";
  await Promise.all(both.map(c => c.canvas.waitFor()));
  await until(() => both.every(c => c.snapshot.duo?.night?.widths && c.snapshot.pickLeft));
  await sleep(500);
  const n = a.snapshot.duo.night;
  check(n.widths.loft >= 4 && n.widths.loft === b.snapshot.duo.night.widths.loft);
  check(a.snapshot.groundLoot.length === 8 && a.snapshot.groundLoot.every(l => l.equipment));
  await capture(b.page, "hall");
  const kinds = restart ? [] : checkNight ? [null, "turret"] : checkLoot ? ["mine", "ice"] : ["ice", "turret"];
  step = "窄屏拖动不拾取，回中后轻点走向物品，到达才领取";
  const r = await b.canvas.boundingBox();
  await b.page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await b.page.mouse.down();
  await b.page.mouse.move(r.x + r.width * .78, r.y + r.height * .6, { steps: 8 });
  await b.page.mouse.up();
  await b.page.locator(".center-room").click();
  check(b.humans.every(p => !p.moveTarget && !p.inBed));
  for (const [i, kind] of kinds.entries()) {
    if (!kind) continue;
    const c = both[i];
    const item = c.snapshot.groundLoot.find(l => l.equipment === kind);
    await hallClick(c, 320 + (item.x - 32) * 32, 96 + (item.y - 8) * 35);
    const player = () => c.humans.find(p => p.id === c.selfId);
    await until(() => player().moveTarget && player().y < 14.5 && !c.snapshot.duo.night.seats[c.seat].pickups, 3500);
  }
  await until(() => both.every(c => kinds.every((kind, i) =>
    !kind || c.snapshot.duo.night.seats[both[i].seat].carrying === kind)), 4500);
  check(both.every(c => c.humans.every(p => p.coins === 160 && !p.inBed)));
  await sleep(220);
  await capture(b.page, "carrying");
  step = "一人选房，两人过门同住，装备自动放置";
  if (matched) await hallClick(b, 384, 74);
  else await a.page.locator(".enter-loft").click();
  await until(() => both.every(c => c.snapshot.duo.night.room === "loft" && c.humans.some(p => !!p.moveTarget)));
  await until(() => both.every(c => c.inDorm && c.snapshot.pickLeft === 0));
  check(both.every(c => c.snapshot.duo.night.seats.every((t,i) => t.side === i && !t.carrying) &&
    c.snapshot.duo.night.neighbors.length === 2 && c.snapshot.dorms[0].buildings.length === (restart ? 0 : 1)));
  if (!restart) {
    const tower = a.snapshot.dorms[0].buildings[0];
    check(tower.kind === (checkLoot ? "mine" : "turret") && tower.builtBy === (checkLoot ? a.seat : b.seat));
    check(a.snapshot.duo.night.gear.ice === (checkNight ? 0 : 10));
  }
  step = previous;
  check(a.room && a.room === b.room && a.selfId && b.selfId && a.selfId !== b.selfId);
  for (const c of [a, b]) {
    check(c.status === "playing" && c.inDorm && c.matched === matched && c.humans.length === 2);
    check(c.humans.every(p => p.connected) && c.humans.some(p => p.id === c.selfId));
    check([3, 2, 1].every(n => c.countdown.has(n)) && !c.errors);
    check(c.team?.skills.join() === "guard,rapid" && !c.team.swapped && c.team.comboAt == null);
    c.countdown.clear();
  }
  check([a.seat, b.seat].sort().join() === "0,1");
}

async function cooperate(host, guest) {
  const both = [host, guest];
  step = "双方确认交换技能，两个操作面板同步更新";
  await host.page.locator(".duo-swap").click();
  await until(() => guest.team.swap?.seat === host.seat);
  await guest.page.locator(".duo-swap").click();
  await until(() => both.every(c => c.team.swapped && c.team.skills.join() === "rapid,guard"));
  for (const c of both) {
    const name = c.team.skills[c.seat] === "guard" ? "紧急加固" : "火力全开";
    await c.page.locator(".duo-skill").filter({ hasText: name }).waitFor();
  }
  pass();

  step = "一键信号通知搭档，双方在 3 秒内释放技能并触发合击";
  await until(() => both.every(c => c.elapsed >= 8));
  await host.page.locator(".duo-signal-combo").click();
  await guest.page.locator(".duo-signal-note").filter({ hasText: "一起放技能" }).waitFor();
  await guest.page.locator(".duo-skill.is-linked").waitFor();
  await host.page.locator(".duo-skill").click();
  await guest.page.locator(".duo-skill").filter({ hasText: "立即合击" }).waitFor();
  await guest.page.locator(".duo-skill").click();
  await until(() => both.every(c => c.team.comboAt != null && c.team.comboReadyAt > c.elapsed &&
    c.team.readyAt.guard > c.elapsed && c.team.readyAt.rapid > c.elapsed));
  await Promise.all(both.map(c => c.page.locator(".duo-combo-hit").waitFor()));
  check(host.team.comboAt === guest.team.comboAt);
  for (const c of both) {
    check(await c.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  await capture(guest.page, "combo");
  pass();
}

function checkCooldown(c, before) {
  check(c.team.swapped && c.team.comboAt === before.comboAt && c.team.comboReadyAt === before.comboReadyAt);
  check(c.team.readyAt.guard === before.readyAt.guard && c.team.readyAt.rapid === before.readyAt.rapid);
}

async function pickBoon(host, guest) {
  step = "第二波展示同一组三选一，只有轮到的玩家能选择，双方同步强化记录";
  const both = [host, guest];
  await until(() => both.every(c => c.team.offer?.wave === 2), 65000);
  const offer = host.team.offer;
  check(offer.seat === guest.team.offer.seat && new Set(offer.choices).size === 3);
  check(offer.choices.join() === guest.team.offer.choices.join());
  const chooser = host.seat === offer.seat ? host : guest;
  const partner = chooser === host ? guest : host;
  const options = chooser.page.locator(".duo-boon-choice");
  await options.nth(2).waitFor();
  check(await options.count() === 3 && await partner.page.locator(".duo-boon-choice:enabled").count() === 0);
  const name = (await options.nth(1).innerText()).match(/睡得更香|荆棘门|双重射击|极寒梦境|绝处逢生|心有灵犀/)?.[0];
  check(name);
  await capture(chooser.page, "boons");
  await options.nth(1).click();
  await until(() => both.every(c => {
    const pick = c.team.picks[0];
    return !c.team.offer && pick?.wave === 2 && !pick.auto && pick.seat === chooser.seat && pick.boon === offer.choices[1];
  }));
  await Promise.all(both.map(c => c.page.locator(".duo-picks").filter({ hasText: name }).waitFor()));
  check(both.every(c => !c.errors));
  pass();
}

async function lootGame(host, guest) {
  const both = [host, guest];
  const night = c => c.snapshot.duo.night;
  const buildings = c => c.snapshot.dorms[0].buildings;
  const tile = async (page, id) => {
    await page.locator(".night-layout").click();
    await page.locator('[data-cell="' + id + '"]').click();
  };
  step = "窄屏地板新格建游戏机，双端同步共享闪电";
  await tile(guest.page, 20);
  await capture(guest.page, "shop");
  await guest.page.locator(".build-option-console:enabled").click();
  await until(() => both.every(c => buildings(c).some(b => b.kind === "console" && b.x === 35 && b.y === 19)));
  await tile(guest.page, 20);
  await guest.page.locator(".relocate").click();
  await guest.page.locator('[data-cell="19"]').click();
  await until(() => both.every(c => buildings(c).some(t => t.kind === "console" && t.x === 29) && c.snapshot.dorms[0].lightning > 0));
  pass();

  step = "房主按序开前三盒，双方看到同一奖励和照妖镜";
  const open = async count => {
    await host.page.locator(".night-box:enabled").click({ timeout: 39000 });
    await until(() => both.every(c => night(c).seats[host.seat].boxes === count));
    check(night(host).seats[host.seat].prize === night(guest).seats[host.seat].prize);
  };
  for (const n of [1, 2, 3]) await open(n);
  check(both.every(c => night(c).mirror === 1 && !night(c).seats[guest.seat].boxes));
  await capture(guest.page, "box");
  pass();

  step = "搭档点击照妖镜，梅花树生效，双方同步扣血和冷却";
  await guest.page.locator(".night-mirror:enabled").click();
  await until(() => both.every(c => night(c).treeUntil > c.elapsed && night(c).caster === guest.seat &&
    c.snapshot.ghosts[0].hp < c.snapshot.ghosts[0].maxHp));
  await capture(guest.page, "mirror");
  await capture(host.page, "mirror-desktop");
  check(both.every(c => night(c).readyAt === night(host).readyAt));
  pass();

  step = "另建炮台、搬到门前，第四盒改造共享火力";
  await tile(guest.page, 12);
  await guest.page.locator(".build-option-turret:enabled").click();
  await until(() => both.every(c => buildings(c).length === 3));
  await tile(guest.page, 12);
  await guest.page.locator(".relocate").click();
  await guest.page.locator('[data-cell="1"]').click();
  await until(() => both.every(c => buildings(c).some(t => t.kind === "turret" && t.x === 31 && t.y === 16)));
  await open(4);
  check(night(host).mods.length === 1 && night(host).mods[0] === night(guest).mods[0]);
  await capture(guest.page, "mod");
  pass();

  await pickBoon(host, guest);
  step = "共享镜子只进化一次，刷新保留装备、炮台和 AI 支援";
  await guest.page.locator(".night-evolve:enabled").click();
  await until(() => both.every(c => night(c).mirror > 1 && night(c).helperDamage > 0));
  const welcome = guest.welcomes;
  await guest.page.reload();
  await guest.canvas.waitFor();
  await until(() => guest.welcomes > welcome && guest.inDorm);
  check(night(guest).mirror === night(host).mirror && night(guest).seats[host.seat].boxes === 4 &&
    night(guest).helperDamage > 0 && buildings(guest).length === 3 && both.every(c => !c.errors));
  await guest.page.locator(".journal-toggle").click();
  await guest.page.locator(".night-record").waitFor();
  await capture(guest.page, "equipment");
  await guest.page.locator(".journal-toggle").click();
  pass();
  if (checkRescue) await rescueAndFinish(host, guest);
}

// 停止建造，自然等待破门、倒下与床毁，全程只用公开快照和 UI。
async function rescueAndFinish(host, guest) {
  const both = [host, guest];
  step = "房门从有耐久到自然破门，双端进入 8 秒危机期并显示床减伤 75%";
  check(both.every(c => c.doorHp > 0 && c.bedHp > 0));
  await until(() => both.every(c => c.doorHp === 0), 145000);
  check(both.every(c => c.status === "playing" && c.bedHp > 0 && c.inDorm &&
    c.team.crisisUntil === c.breachedAt + 8 && c.breachedAt === host.breachedAt));
  await Promise.all(both.map(c => c.page.locator(".duo-crisis").filter({ hasText: "床减伤 75%" }).waitFor()));
  await capture(guest.page, "breach");
  pass();

  step = "倒下方仍可施法，存活方救起搭档，双端同步剩余次数和护床状态";
  await until(() => both.every(c => c.humans.filter(p => !p.alive).length === 1), 60000);
  const helper = both.find(c => c.humans.some(p => p.id === c.selfId && p.alive));
  const fallen = both.find(c => c !== helper);
  check(helper && fallen && both.every(c => c.status === "playing" && c.bedHp > 0 && c.team.revives === 2));
  await fallen.page.locator(".duo-crisis").filter({ hasText: "你已倒下" }).waitFor();
  check(await fallen.page.locator(".duo-revive").count() === 0);
  await fallen.page.locator(".duo-skill").click();
  await until(() => helper.team.readyAt[fallen.team.skills[fallen.seat]] > helper.elapsed);
  await helper.page.locator(".duo-revive").click();
  await until(() => both.every(c => c.team.revives === 1 && c.inDorm && c.humans.every(p => p.alive) &&
    c.team.bedShieldUntil > c.elapsed && c.team.stats[helper.seat].revives === 1 && !c.team.stats[fallen.seat].revives));
  await Promise.all(both.map(c => c.page.locator(".duo-skill-note").filter({ hasText: "护床" }).waitFor()));
  await capture(helper.page, "rescue");
  pass();

  step = "床毁才判负，双端结算表显示相同的收入、伤害、维修和救援";
  await until(() => both.every(c => c.status === "ended"), 100000);
  check(both.every(c => c.bedHp === 0 && c.endReason === "bed-destroyed" && !c.errors));
  check(JSON.stringify(host.team.stats) === JSON.stringify(guest.team.stats));
  for (const c of both) {
    await c.page.locator(".duo-results").filter({ hasText: "双人床被摧毁" }).waitFor();
    const table = c.page.locator(".duo-contribution");
    await table.waitFor();
    const values = await table.locator("td").allTextContents();
    const expected = ["income", "damage", "repair", "revives"].flatMap(key => c.team.stats.map(row => row[key]));
    check(values.length === 8 && values.every((val, i) => Number(val.replaceAll(",", "")) === expected[i]));
  }
  await capture(guest.page, "results");
  pass();

  step = "床毁后重开，回大厅、重新倒计时，双端回到首波空宿舍";
  await guest.button("再来一局").click();
  await until(() => both.every(c => c.status === "lobby"));
  await host.button("一起守夜").click();
  await verifyGame(host, guest, false, true);
  check(both.every(c => c.bedLevel === 1 && c.team.revives === 2 && !c.team.picks.length &&
    !c.snapshot.dorms[0].buildings.length && c.snapshot.wave === 1));
  await capture(guest.page, "restart");
  pass();
}

async function classic(host, guest) {
  const both = [host, guest];
  const dorm = c => c.snapshot.dorms.find(d => d.id === "dorm-6");
  async function click(c, x, y) {
    const pos = await c.page.evaluate(([x, y]) => {
      const scene = window.boards.at(-1).deref();
      const view = scene.cameras.main.worldView;
      const r = scene.game.canvas.getBoundingClientRect();
      return { x: r.width * ((x + .5) * 32 - view.x) / view.width,
        y: r.height * ((y + .5) * 32 - view.y) / view.height };
    }, [x, y]);
    await c.canvas.click({ position: pos });
  }
  step = "旧存档双端进六宿舍，扩建、四 AI、静态纹理和选房计时";
  for (const c of both) {
    await c.canvas.waitFor();
    await c.page.waitForFunction(() => window.boards.at(-1)?.deref()?.textures?.exists("classic-floor"));
    const s = c.snapshot;
    check(!s.duo && s.players.filter(p => p.isAI).length === 4 && s.dorms.length >= 8 && s.pickLeft > 0);
  }
  pass();
  step = "点击移动到 302 床边，两人同住并上床";
  await sleep(900);
  for (const c of both) await click(c, 36, 44);
  for (const c of both) await c.page.locator(".bed-btn:enabled").first().click();
  await until(() => both.every(c => c.humans.every(p => p.dormId === "dorm-6" && p.inBed)));
  pass();
  step = "门内建塔，双方同步建筑和经济，坐标与操作面板一致";
  await sleep(650);
  await click(host, 36, 44);
  await host.page.locator(".build-option-turret").click();
  await until(() => both.every(c => dorm(c).buildings.length === 1));
  const coins = dorm(host).coins;
  await until(() => both.every(c => dorm(c).coins > coins));
  await capture(host.page, "classic");
  pass();
  step = "准备结束，双端进入旧版多鬼战斗并继续推进";
  await until(() => both.every(c => !c.snapshot.pickLeft && c.snapshot.ghosts.length), 42000);
  const elapsed = host.elapsed;
  await until(() => both.every(c => c.elapsed >= elapsed + 4));
  check(both.every(c => !c.errors && dorm(c).buildings.length === 1));
  await capture(host.page, "classic-battle");
  pass();
}

// UI-only defense strategy. Snapshots are read-only and the local Worker
// advances the same clocks as a regular pair of browsers.
async function defend(host, guest) {
  const both = [host, guest];
  step = "将带入的炮塔搬到门左侧";
  const carried = host.snapshot.dorms[0].buildings[0];
  if (carried.x !== 31) {
    await guest.page.locator(".night-layout").click();
    await guest.page.locator('[data-cell="2"]').click();
    await guest.page.locator(".relocate").click();
    await guest.page.locator('[data-cell="1"]').click();
    await until(() => both.every(c => c.snapshot.dorms[0].buildings[0].x === 31));
  }
  const tower = (slot, kind, price) => [1, 1, 2, 4, 7].map((n, i) => ({
    slot, kind, cost: price * n, level: i + 1,
  }));
  const turret = tower(1, "turret", 80);
  const queues = [
    [...[80,180,400,900].map(cost => ({cost})), ...tower(2,"frost",110), ...tower(3,"repair",100)],
    [tower(8,"generator",120)[0], ...turret.slice(1), ...tower(6,"repair",100)],
  ];
  const dorm = c => c.snapshot.dorms[0];
  let wave = 0;
  const started = performance.now();
  const seen = [];
  const building = (c, slot) => dorm(c).buildings.find(b =>
    b.x === [31,33,30,34][(slot-1)%4] && b.y === (slot > 4 ? 17 : 16));
  async function buy(c, order) {
    const { page } = c;
    if (!order.slot) {
      const before = c.bedLevel;
      await page.locator(".upgrade-bed").click();
      await until(() => both.every(p => p.bedLevel === before + 1));
      return;
    }
    await page.locator(".night-layout").click();
    await page.locator('[data-cell="' + order.slot + '"]').click();
    if (order.level === 1) await page.locator(".build-option-" + order.kind).click();
    else {
      await page.locator(".upgrade-building").click();
      await page.locator(".back-to-room").click();
    }
    await until(() => both.every(p => building(p, order.slot)?.level === order.level));
  }

  let last = -1;
  while (wave < 11) {
    step = "长局同步，第 " + wave + " 波，已过 " + last + " 秒";
    await until(() => both.every(c => c.elapsed > last && c.elapsed === host.elapsed));
    last = host.elapsed;
    check(both.every(c => !c.errors && c.snapshot.wave === host.snapshot.wave) && last < 800);
    if (host.status === "ended") {
      step = "双端均守到第 420 秒天亮，贡献一致";
      check(last === 420 && both.every(c => c.endReason === "dawn" && dorm(c).buildings.length === 5));
      check(JSON.stringify(host.team.stats) === JSON.stringify(guest.team.stats));
      for (const c of both) await c.page.locator(".duo-results").filter({hasText:"天亮了"}).waitFor();
      await capture(guest.page, "dawn");
      console.log("dawn", host.snapshot.duo.path, "wall seconds", Math.round((performance.now()-started)/1000));
      pass();
      step = "继续无尽，防线和余额保留";
      const ids = dorm(host).buildings.map(b => b.id).join();
      const wallets = host.humans.map(p => p.coins).join();
      await guest.button("继续无尽").click();
      await until(() => both.every(c => c.snapshot.duo.endless && c.status === "playing"));
      check(both.every(c => dorm(c).buildings.map(b => b.id).join() === ids && c.humans.map(p => p.coins).join() === wallets));
      pass();
      queues[0].push(...tower(4,"laser",200), ...tower(5,"laser",200));
      queues[1].push(...tower(7,"laser",200));
    }
    if (wave !== host.snapshot.wave) {
      wave = host.snapshot.wave;
      seen.push(wave);
      console.log("wave", wave, "elapsed", last, "buildings", dorm(host).buildings.length, "door", host.doorHp);
      if (wave === 8) await capture(host.page, "late");
      if (wave === 11) break;
    }
    if (host.team.offer) {
      const {seat, choices} = host.team.offer;
      const pick = ["sleep","sync","lastStand","shelter","supply","ice","thorns","double","rally"].find(b => choices.includes(b));
      await both.find(c => c.seat === seat).page.locator(".duo-boon-choice").nth(choices.indexOf(pick)).click();
      await until(() => both.every(c => !c.team.offer));
    }
    for (const [i,c] of both.entries()) {
      const d = dorm(c);
      const coins = c.humans.find(p => p.id === c.selfId).coins;
      const order = queues[i][0];
      if (d.doorHp > 0 && d.doorHp < d.doorMaxHp * 0.6 && coins >= d.doorLevel * 150 + 30 * Math.max(0, d.doorLevel - 3) ** 2) {
        step = "升级门，第 " + wave + " 波";
        await c.page.locator(".upgrade-door").click();
        await until(() => both.every(p => dorm(p).doorLevel === d.doorLevel + 1));
      } else if (order && coins >= order.cost) {
        step = "购买 " + (order.kind || "bed") + " 第 " + last + " 秒";
        await buy(c, queues[i].shift());
      }
    }
  }
  step = "无尽连续通过第 9 和 10 波，双端进入第 11 波";
  check(seen.join() === "1,2,3,4,5,6,7,8,9,10,11" &&
    both.every(c => c.snapshot.duo.endless && dorm(c).buildings.length === 8 && !c.errors));
  await Promise.all(both.map(c => c.page.getByText("无尽 · 第 11 波").waitFor()));
  await capture(host.page, "endless");
  pass();
}

async function run(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  context.setDefaultTimeout(15000);
  // 只验证应用提交给剪贴板的文本，不读写主机剪贴板。
  await context.addInitScript(() => {
    // 只模拟一次浏览器连接关闭。真实 Worker、重试定时器和握手路径不变。
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        if (new URL(this.url).pathname.startsWith("/api/rooms/")) {
          window.interruptRoom = () => this.close();
        }
      }
    };
    Object.defineProperty(navigator, "share", {
      value: async ({ url }) => { window.sharedInvite = url; },
    });
    Object.defineProperty(navigator, "clipboard", {
      value: { async writeText(text) { window.copiedInvite = text; } },
    });
  });

  step = "一键创建私人房，显示本地二维码和仅带房间号的邀请链接";
  const host = await tab(context);
  await host.page.goto(origin);
  await host.button("邀请搭档一起玩").click();
  const link = await host.page.getByLabel("邀请链接").inputValue();
  const qr = host.page.locator('svg[aria-label="邀请二维码"]');
  await qr.waitFor();
  check(await qr.locator("path, rect, use").count() > 0);
  check(/^[A-Z0-9]{5}$/.test(host.room) && link === origin + "/?room=" + host.room);
  check(host.selfId && host.humans.length === 1 && !host.matched);
  await capture(host.page, "invite");
  pass();

  step = "复制按钮写入同一邀请链接";
  await host.button("复制链接").click();
  await host.page.waitForFunction(expected => window.copiedInvite === expected, link);
  pass();

  step = "系统分享只传递公开邀请链接";
  await host.button("系统分享").click();
  await host.page.waitForFunction(expected => window.sharedInvite === expected, link);
  pass();

  step = "同一浏览器新标签页自动定位，确认加入前不占席";
  const guest = await tab(context);
  await guest.page.setViewportSize({ width: 390, height: 844 });
  await guest.page.goto(link);
  await guest.button("一起守夜").waitFor();
  const info = await context.request.get(origin + "/api/rooms/" + host.room);
  check(info.ok() && (await info.json()).players.length === 1 && !guest.welcomes);
  pass();

  step = "一起守夜后双端独立身份，倒计时 3、2、1 后自动开局";
  await guest.button("一起守夜").click();
  await host.page.locator(".countdown").filter({ hasText: "3" }).waitFor();
  await capture(host.page, "countdown");
  if (checkClassic) return classic(host, guest);
  await verifyGame(host, guest, false);
  if (screenshots) await sleep(1200); // 等待 Phaser 首帧与贴图加载后再留图。
  await capture(guest.page, "game");
  pass();

  if (checkNight) return defend(host, guest);

  step = "走路拾取、一人选房自动同住，窄屏同步床铺升级收入";
  await host.page.locator(".upgrade-bed").click();
  await until(() => host.bedLevel === 2 && guest.bedLevel === 2);
  const from = checkLoot ? 6 : 2;
  await guest.page.locator(".duo-bed-up").filter({ hasText: checkLoot ? /6.*8/ : /2.*4/ }).waitFor();
  check(guest.team.bedUp?.seat === host.seat && guest.team.bedUp.from === from && guest.team.bedUp.to === from + 2);
  pass();

  if (checkLoot) return lootGame(host, guest);
  await cooperate(host, guest);
  step = "刷新恢复原玩家、技能分配和合击冷却";
  const previous = { id: guest.selfId, welcomes: guest.welcomes, room: guest.room, team: guest.team };
  await guest.page.reload();
  await guest.canvas.waitFor();
  check(guest.welcomes > previous.welcomes && guest.selfId === previous.id && guest.room === previous.room);
  check(guest.status === "playing" && guest.inDorm && guest.bedLevel === 2 && host.selfId !== guest.selfId);
  checkCooldown(guest, previous.team);
  pass();

  step = "中断游戏连接";
  const before = guest.welcomes;
  await guest.page.evaluate(() => window.interruptRoom());
  step = "Worker 通知房主搭档暂时离线";
  await until(() => host.humans.some(p => !p.connected));
  step = "浏览器收到连接关闭通知";
  await guest.page.getByText(/重连中/).waitFor({ timeout: 5000 });
  step = "自动重连发送新握手";
  await until(() => guest.welcomes > before);
  step = "自动重连后双端重新在线，身份和进度不变";
  await until(() => host.humans.every(p => p.connected) && guest.stateWelcome === guest.welcomes);
  check(guest.selfId === previous.id && guest.room === previous.room && guest.status === "playing");
  check(guest.inDorm && guest.bedLevel === 2 && !host.errors && !guest.errors);
  checkCooldown(guest, previous.team);
  pass();

  if (checkTimeout || checkRescue) await pickBoon(host, guest);
  if (checkRescue) await rescueAndFinish(host, guest);

  step = "主动离开立即释放席位";
  await guest.button("退出房间").click();
  await until(() => host.humans.length === 1 && host.humans[0].id === host.selfId);
  await host.button("退出房间").click();
  await Promise.all([host, guest].map(c => c.button("快速匹配").waitFor()));
  pass();

  step = "快速匹配可取消";
  await host.button("快速匹配").click();
  await until(() => host.waiting === 1);
  await host.button("取消匹配").waitFor();
  await capture(host.page, "queue");
  await host.button("取消匹配").click();
  await host.button("快速匹配").waitFor();
  pass();

  step = "取消后另一人可独立排队，重新匹配创建全新双人房并开局";
  await guest.button("快速匹配").click();
  await until(() => guest.waiting === 1);
  check(!guest.matchedRoom);
  await host.button("快速匹配").click();
  await verifyGame(host, guest, true);
  check(host.room !== previous.room && host.matchedRoom === host.room && guest.matchedRoom === host.room);
  await Promise.all([host, guest].map(c => c.button("退出房间").click()));
  pass();

  if (checkTimeout) {
    step = "真人队列独自等待 60 秒后由服务端超时清理，未安排 AI 或转入私人房";
    await host.button("邀请搭档一起玩").click();
    await host.page.getByLabel("邀请链接").waitFor();
    const start = performance.now();
    await guest.button("快速匹配").click();
    await guest.button("快速匹配").waitFor({ timeout: 70000 });
    check(performance.now() - start >= 60000 && guest.timedOut && host.humans.length === 1);
    await host.button("退出房间").click();
    pass();
  }
}

let browser;
try {
  const origin = localOrigin();
  step = "启动浏览器";
  browser = await chromium.launch({
    headless: true, timeout: 15000,
    ...(process.env.CG_BROWSER_PATH
      ? { executablePath: process.env.CG_BROWSER_PATH }
      : { channel: process.env.CG_BROWSER_CHANNEL || "msedge" }),
  });
  await run(browser, origin);
  console.log(passed + "/" + passed + " 项通过");
} catch {
  // Playwright 错误可能含完整链接、路径或页面输入，只打印固定步骤。
  console.error("FAIL ", step);
  process.exitCode = 1;
} finally {
  await browser?.close();
}
