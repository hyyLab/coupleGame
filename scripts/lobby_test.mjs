/**
 * node scripts/lobby_test.mjs [http://127.0.0.1:8787] [--screenshots] [--timeout] [--rescue]
 * 在同一 Edge 浏览器上下文中用两个标签页验证联机和双人宿舍。仅连接本机。
 * --classic 使用本地 scripts/classic-worker.ts 生成的旧存档。
 * --night P12 真实时钟八波，继续无尽。
 * --p12 独立账号、商店、回收、抢开、首领、换波与强化。
 * --timeout 额外等待第二波的免费强化以及真人队列的服务端超时。
 * --events 两端选职、送金、双人机关、查寝和默契暗选。加 --caught 故意躲柜被宿管抓到。
 * --explore 点格拾取、藏柜重连、追击、背起搭档并冲刺回家。
 * --routes 实物局预览远途、一键往返、战术入账并抢开。
 * --p10 双端大地图、组件升级、矿机离床产金与门耐久。
 * --loot 场景开四盒、搬塔、启动和进化奇物。与 --rescue 组合可继续到结算和重开。
 * --rescue 选择强化后不建塔，等真实破门，操作救援并核对床毁结算。
 */
import { BATTLE, FOCUS, GOODS, REST, rare, wearable } from "../src/game/run.ts";
import { campus } from "../src/game/explore.ts";
import { probe } from "./stress.mjs";
import { reader } from "./replica.mjs";
import { chromium } from "playwright-core";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const screenshots = args.includes("--screenshots");
const checkRescue = args.includes("--rescue");
const checkClassic = args.includes("--classic");
const checkLoot = args.includes("--loot");
const caught = args.includes("--caught");
const checkEvents = args.includes("--events") || caught;
const checkRoutes = args.includes("--routes");
const checkPolish = args.includes("--p10");
const checkExplore = args.includes("--explore");
const checkRun = args.includes("--p12");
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
  const positionals = args.filter(arg => !["--screenshots", "--timeout", "--rescue", "--night", "--classic", "--loot", "--explore", "--events", "--caught", "--p10", "--p12", "--routes"].includes(arg));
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
  if (screenshots) await page.screenshot({ path: ".wrangler/screenshots/p8-" + name + ".png", fullPage: true });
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
      if (packet.type === "error" || packet.state?.exploreClock || packet.state?.eventSecret) c.errors++;
      if (packet.type === "delta") c.deltas = (c.deltas ?? 0) + 1;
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

async function overview(c) {
  await c.page.locator(".map-overview").click();
  await c.page.waitForFunction(h => {
    const canvas = document.querySelector(".exploring canvas");
    return canvas?.width === 640 && canvas.height === h;
  }, campus.height);
}
async function mapClick(c, cell) {
  const r = await c.canvas.boundingBox();
  await c.canvas.click({position:{x:r.width*campus.px(cell)/640, y:r.height*campus.py(cell)/campus.height}});
}
function mines(c) {
  return c.snapshot.dorms[0].buildings.reduce((sum, b) =>
    sum + (b.kind === "mine" ? [1,2,4,6,9][b.level-1] : 0), 0);
}

async function verifyGame(a, b, matched, restart = false) {
  const both = [a, b];
  const previous = step;
  step = "双端走廊只见盲盒和门号，公开帧没有奖品和房型";
  await Promise.all(both.map(c => c.canvas.waitFor()));
  await until(() => both.every(c => c.snapshot.duo?.night?.widths && c.snapshot.pickLeft));
  await sleep(500);
  check(both.every(c => {
    const n = c.snapshot.duo.night;
    return n.blind && !n.room && !Object.keys(n.widths).length && c.snapshot.groundLoot.length === 8 &&
      c.snapshot.groundLoot.every(l => !l.equipment && l.quality === "common");
  }));
  check(!/暖灯阁|星空厅/.test(await b.page.locator(".hall-rooms").innerText()));
  await capture(b.page, "hall");
  if (checkEvents) {
    step = "两席分别选择工程师和守护者，选职不挪动画布";
    for (const [i, c] of both.entries()) {
      const job = i ? "guardian" : "engineer";
      const rect = await c.canvas.boundingBox();
      await c.page.locator(".coop-job").click();
      await c.page.locator('[data-job="' + job + '"]').click();
      await until(() => both.every(x => x.snapshot.duo.night.coop?.jobs[c.seat] === job));
      check(JSON.stringify(rect) === JSON.stringify(await c.canvas.boundingBox()));
    }
    pass();
  }
  const picks = restart || checkNight || checkRun || checkPolish || checkRoutes ? [] : [0, 3];
  step = "窄屏拖动不拾取，回中后轻点走向物品，到达才领取";
  const r = await b.canvas.boundingBox();
  await b.page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await b.page.mouse.down();
  await b.page.mouse.move(r.x + r.width * .78, r.y + r.height * .6, { steps: 8 });
  await b.page.mouse.up();
  await b.page.locator(".center-room").click();
  check(b.humans.every(p => !p.moveTarget && !p.inBed));
  for (const [i, id] of picks.entries()) {
    const c = both[i];
    const item = c.snapshot.groundLoot[id];
    await hallClick(c, 320 + (item.x - 32) * 32, 96 + (item.y - 8) * 35);
    const player = () => c.humans.find(p => p.id === c.selfId);
    await until(() => player().moveTarget && player().y < 14.5 && !c.snapshot.duo.night.seats[c.seat].pickups, 3500);
  }
  await until(() => both.every(c => picks.every((id, i) =>
    c.snapshot.groundLoot[id].claimedBy === both[i].selfId && c.snapshot.duo.night.seats[both[i].seat].carrying)), 4500);
  const carried = a.snapshot.duo.night.seats;
  check(JSON.stringify(carried) === JSON.stringify(b.snapshot.duo.night.seats));
  check(both.every(c => c.humans.every(p => p.coins === 160 && !p.inBed)));
  await sleep(220);
  await capture(b.page, "carrying");
  step = "一人选房，两人过门同住，装备自动放置";
  if (matched) await hallClick(b, 384, 74);
  else await a.page.locator(".enter-loft").click();
  await until(() => both.every(c => c.snapshot.duo.night.gate === "loft" && !!c.snapshot.duo.night.room && c.humans.some(p => !!p.moveTarget)));
  await until(() => both.every(c => c.inDorm && c.snapshot.pickLeft === 0));
  for (const c of both) {
    const n = c.snapshot.duo.night, d = c.snapshot.dorms[0], w = n.widths[n.room];
    check(n.fixtures && c.snapshot.duo.run?.expedition && c.snapshot.duo.run?.shops.length === 2 && n.explore?.p10 && n.seats.every((t,i) => t.side === i && !t.carrying && !t.advanced) &&
      n.neighbors.length === 2 && w >= 2 && w <= 5 && d.doorMaxHp === 1000 + (5 - w) * 100);
    let ice = 0;
    for (const [i, seat] of carried.entries()) {
      if (!seat.carrying) continue;
      if (seat.carrying === "ice") ice = ice || seat.advanced ? 22 : 10;
      else check(d.buildings.some(t => t.kind === seat.carrying && t.level === (seat.advanced ? 2 : 1) && t.builtBy === i &&
        t.x === 32 + (i ? 1 : -1) * (t.kind === "turret" ? 1 : w) && t.y === (t.kind === "turret" ? 16 : 19)));
    }
    check(n.gear.ice === ice && d.buildings.length === carried.filter(t => t.carrying && t.carrying !== "ice").length);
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

async function accountData(c) {
  return c.page.evaluate(() => new Promise((resolve,reject) => {
    const req = indexedDB.open("couplegame.local",1);
    req.onsuccess = () => {
      const db = req.result;
      const all = db.transaction("accounts").objectStore("accounts").getAll();
      all.onsuccess = () => { resolve(all.result); db.close(); };
      all.onerror = reject;
    };
    req.onerror = reject;
  }));
}
async function recorded(c, event) {
  const started = Date.now();
  while (!(await accountData(c)).some(row => row.profile.nights.some(n=>n.room===c.room && n.events.includes(event)))) {
    check(Date.now()-started < 6000);
    await sleep(60);
  }
}

async function events(host, guest) {
  const both = [host,guest], n = c => c.snapshot.duo.night;
  const all = fn => until(() => both.every(c => fn(n(c), c)));
  const wallet = c => c.humans.find(p => p.id === c.selfId).coins;
  const before = both.map(wallet);
  step = "搭档送金，双端确认同一笔转账和冷却";
  await host.page.locator(".coop-open").click();
  await host.page.locator('[data-gesture="gift"]').click();
  await all(n => n.coop.gesture?.kind === "gift" && n.coop.ready[host.seat] > 0);
  check(wallet(host) < before[0] && wallet(guest) >= before[1] + 50);
  await capture(guest.page, "gift");
  pass();
  step = "下床分踩左右机关，宿管广播，走廊中央只开一次";
  await host.page.locator(".rush-wave").click();
  await guest.page.locator(".duo-skill").click();
  await Promise.all(both.map(c => c.page.locator(".leave-bed").click()));
  await Promise.all(both.map(overview));
  await Promise.all(both.map((c,i) => mapClick(c, campus.PLATES[i])));
  await all(n => n.coop.chest === "open" && n.coop.inspection);
  await guest.page.getByText("宿管查寝！所有人立即回床！", {exact:true}).waitFor();
  await capture(guest.page, "inspection");
  await mapClick(guest, campus.CHEST);
  await all(n => n.coop.chest === "taken" && n.explore.out[guest.seat]?.treasure === 260);
  pass();
  step = "两人在查寝前回床，金箱到账，搭档互动不挤压小屏";
  const gold = wallet(guest);
  if (caught) {
    step = "宿管只追逾期未回床的一席，躲柜被抓后搭档背回";
    await guest.page.locator(".go-home").click();
    await host.page.locator(".hide").click();
    await all(n => n.explore.out[host.seat]?.hidden && !n.explore.out[guest.seat]);
    await all(n => n.coop.inspection?.caught === (1 << host.seat));
    await all(n => n.explore.out[host.seat]?.downUntil && !n.explore.out[guest.seat]);
    await guest.page.locator(".leave-bed").click();
    await guest.page.locator(".carry").click();
    await all(n => n.explore.out[guest.seat]?.cell === n.explore.out[host.seat]?.cell);
    await guest.page.locator(".carry").click();
    await guest.page.locator(".sprint").click();
    await recorded(guest,"carry");
  } else await Promise.all(both.map(c => c.page.locator(".go-home").click()));
  await all((n,c) => c.inDorm && !n.coop.inspection);
  check(wallet(guest) >= gold + 260);
  await guest.page.setViewportSize({ width: 320, height: 568 });
  await sleep(250);
  const rect = await guest.canvas.boundingBox();
  await guest.page.locator(".coop-open").click();
  await guest.page.locator('[data-gesture="hug"]').click();
  await all(n => n.coop.gesture.kind === "hug");
  check(JSON.stringify(rect) === JSON.stringify(await guest.canvas.boundingBox()));
  pass();
  step = "第 18 秒暗选，两端同选获得双倍，结算事件进入本机档";
  await all(n => n.coop.event?.kind === "choice");
  const coins = both.map(wallet);
  await Promise.all(both.map(c => c.page.locator(".bulletin").click()));
  await host.page.locator('[data-choice="0"]').click();
  await all(n => n.coop.event?.taken === (1 << host.seat));
  await capture(guest.page, "choice");
  await guest.page.locator('[data-choice="0"]').click();
  await all(n => n.coop.synced && !n.coop.event);
  await recorded(guest, "sync");
  check(both.every((c,i) => wallet(c) >= coins[i] + 120 && !c.errors && c.deltas > 10));
  check(await guest.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 &&
    document.documentElement.scrollHeight <= innerHeight + 1));
  pass();
}

async function explore(host, guest) {
  const both = [host, guest];
  const map = c => c.snapshot.duo.night.explore;
  const runner = (c, who = guest) => map(c).out[who.seat];
  const coins = c => c.humans.find(p => p.id === guest.selfId).coins;
  const leave = c => c.page.locator(".leave-bed").click();
  const { HOME, FINDS, LOCKERS, cell, lane } = campus;
  const screenFits = c => c.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 &&
    document.documentElement.scrollHeight <= innerHeight + 1);

  step = "两端协商 P10，下床只保留矿机收入，点医务室沿通道走到才装包";
  check(both.every(c => map(c)?.out.every(r => r === null)));
  const deltas = guest.deltas;
  await leave(guest);
  await until(() => both.every(c => runner(c)?.cell === HOME));
  await guest.page.locator(".explore-panel").waitFor();
  await overview(guest);
  const start = coins(guest);
  const elapsed = guest.elapsed;
  await mapClick(guest, FINDS[3].at);
  await until(() => both.every(c => runner(c)?.target === FINDS[3].at && runner(c).cell !== HOME && !runner(c).bag.length));
  await until(() => both.every(c => runner(c)?.bag[0] === 3));
  check(both.every(c => coins(c) >= start + (c.elapsed - elapsed) * mines(c) && coins(c) <= start + 2*(c.elapsed-elapsed)*mines(c) && c.elapsed > elapsed && !c.inDorm));
  check(await screenFits(guest));
  await capture(guest.page, "explore-bag");
  pass();

  step = "走回宿舍才入账，金币、共享电量及上床状态一致";
  const power = guest.snapshot.dorms[0].lightning;
  await guest.page.locator(".go-home").click();
  await until(() => both.every(c => c.inDorm && !runner(c)));
  check(both.every(c => coins(c) >= start + 30 && c.snapshot.dorms[0].lightning >= power + 5));
  pass();

  step = "点柜子躲藏，刷新恢复藏身位置，窄屏仍可操作";
  await leave(guest);
  await guest.page.locator(".hide").click();
  await until(() => both.every(c => runner(c)?.hidden && runner(c).cell === LOCKERS[3]));
  const before = guest.welcomes, id = guest.selfId;
  await guest.page.reload();
  await guest.page.locator(".explore-panel").waitFor();
  check(guest.welcomes > before && guest.selfId === id && runner(guest).hidden);
  await guest.page.setViewportSize({ width:320, height:568 });
  await sleep(250);
  check(await screenFits(guest));
  await capture(guest.page, "explore-hidden");
  await guest.page.setViewportSize({ width:390, height:844 });
  await until(() => map(guest).patrol === cell(campus.COLS-2,lane), 20000);
  check(both.every(c => runner(c).hidden && map(c).chase === undefined));
  pass();

  step = "出柜取邻居宿舍物资，巡逻鬼发现并追击，倒地保留背包";
  await guest.page.locator('[data-site="2"]').click();
  await until(() => both.every(c => runner(c)?.bag[0] === 2));
  const waiting = coins(guest), left = guest.elapsed;
  await until(() => both.every(c => map(c).chase === guest.seat), 20000);
  await capture(guest.page, "explore-chase");
  await until(() => both.every(c => runner(c)?.downUntil && runner(c).bag[0] === 2));
  check(both.every(c => coins(c) >= waiting && coins(c) <= waiting + 2*(c.elapsed-left)*mines(c) && !c.humans.find(p => p.id === id).alive));
  pass();

  step = "搭档离床接近，背起后同步慢行，一次冲刺把人和物资带回";
  await leave(host);
  await host.page.locator(".carry").click();
  await until(() => both.every(c => runner(c,host)?.cell === runner(c).cell));
  await host.page.locator(".carry").click();
  await until(() => both.every(c => runner(c,host)?.carry));
  await capture(host.page, "explore-carry");
  await host.page.locator(".go-home").click();
  await until(() => both.every(c => runner(c,host)?.cell === campus.nextCell(FINDS[2].at,HOME) && runner(c)?.cell === runner(c,host).cell));
  await host.page.locator(".sprint").click();
  await until(() => both.every(c => runner(c,host)?.carry?.burst > 0));
  await until(() => both.every(c => c.inDorm && map(c).out.every(r => !r)));
  check(both.every(c => coins(c) >= waiting + 90 && c.team.stats[host.seat].revives === 1 &&
    c.team.revives === 2 && c.humans.every(p => p.alive) && !c.errors));
  check(guest.deltas > deltas + 20);
  await recorded(guest, "chased");
  await recorded(host, "carry");
  await guest.page.locator(".upgrade-bed").click();
  await until(() => both.every(c => c.bedLevel === 2));
  pass();
}

async function routes(host,guest) {
  const both = [host,guest], page = guest.page;
  const trips = c=>c.snapshot.duo.run.expedition;
  const out = c=>c.snapshot.duo.night.explore.out[guest.seat];
  step = "320 像素查看四处往返路线、奖励与倒计时，不离床";
  await page.setViewportSize({width:320,height:568});
  await page.locator(".route-open").click();
  const panel = page.locator(".routes");
  check(await panel.locator("[data-route]").count()===4);
  check(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1));
  check(both.every(c=>c.inDorm));
  await capture(page,"routes");
  pass();
  step = "单人前往东侧商店，装包不结算，自动返程后双端共享战术";
  await panel.locator('[data-route="1"]').click();
  await until(()=>both.every(c=>out(c)?.bag.includes(1) && out(c).target===campus.HOME));
  check(both.every(c=>!trips(c).queued && !c.snapshot.duo.run.crystals));
  await until(()=>both.every(c=>c.inDorm && trips(c).queued===2 && c.snapshot.duo.run.crystals===2));
  await page.locator(".trip-cue").filter({hasText:"门床减伤"}).waitFor();
  check(both.every(c=>trips(c).receipts[guest.seat]?.bolt===20 && !c.errors));
  await capture(page,"delivery");
  pass();
  step = "抢开后下波减伤转为生效，刷新保留同一份回执";
  await host.page.locator(".rush-wave").click();
  await until(()=>both.every(c=>!trips(c).queued && trips(c).active===2));
  const before = guest.welcomes;
  await page.reload();
  await until(()=>guest.welcomes>before && trips(guest).active===2);
  await page.locator(".journal-toggle").click();
  await page.locator(".trip-history").filter({hasText:"本波生效"}).waitFor();
  check(JSON.stringify(trips(host))===JSON.stringify(trips(guest)) && !guest.errors);
  pass();
}

async function polish(host, guest) {
  const both = [host, guest], kit = c => c.snapshot.duo.night.explore.p10;
  const d = c => c.snapshot.dorms[0], wallet = c => c.humans.find(p => p.id === guest.selfId).coins;
  const page = guest.page;
  step = "双端门价与 +350 一致，首盒必得共享奇物";
  const hp = host.doorHp;
  await host.page.locator(".upgrade-door").filter({hasText:"+350"}).click();
  await until(() => both.every(c => c.doorHp === hp + 350 && d(c).doorMaxHp === hp + 350));
  await page.getByRole("button",{name:"看门"}).click();
  await sleep(150);
  const position = await guest.canvas.evaluate(c => {
    const r = c.getBoundingClientRect();
    return {x:r.width*(.5+90/c.width), y:r.height*135/c.height};
  });
  await guest.canvas.click({position});
  await page.locator(".open-supply").click();
  await until(() => both.every(c => Object.values(kit(c).levels).includes(1)));
  const key = Object.keys(kit(host).levels).find(k => kit(host).levels[k]);
  const fixture = host.snapshot.duo.night.fixtures[key];
  check(kit(guest).levels[key] === 1 && Number.isInteger(fixture));
  await page.locator(".night-layout").click();
  const cell = page.locator('[data-fixture="'+key+'"]');
  check(Number(await cell.getAttribute("data-cell"))===fixture+1);
  const [row,col]=await cell.evaluate(el=>[Number(el.style.gridRow),Number(el.style.gridColumn)]);
  await capture(page,"fixture-grid");
  await cell.click();
  await page.locator(".fixture-panel").filter({hasText:"Lv1"}).waitFor();
  await page.locator(".back-to-room").click();
  // 直接点桌面画布的同一格，与手机快捷地板选择交叉核对。
  const n=host.snapshot.duo.night, w=n.widths[n.room], x=col-w-Number(col<=w);
  await host.page.getByRole("button",{name:"看床"}).click();
  await sleep(150);
  const point = await host.canvas.evaluate((canvas,[dx,y])=>{
    const r=canvas.getBoundingClientRect();
    return {x:r.width*(.5+dx/canvas.width),y:r.height*(1+(y-360)/canvas.height)};
  },[x*42+Math.sign(x)*2,187+(row-1)*44]);
  await host.canvas.click({position:point});
  await host.page.locator(".fixture-panel").filter({hasText:(fixture+1)+" 号"}).waitFor();
  await host.page.locator(".back-to-room").click();
  pass();
  step = "首趟引导、拖动不走路、跟随和全图、医务室回床才给组件";
  await page.locator(".leave-bed").click();
  await page.locator('[data-site="3"][data-guide="true"]').waitFor();
  await page.waitForFunction(() => document.querySelector(".exploring canvas")?.width < 640);
  const rect = await guest.canvas.boundingBox();
  const startX = rect.x + rect.width/2, startY = rect.y + rect.height/2;
  await page.mouse.move(startX,startY);
  await page.mouse.down();
  await page.mouse.move(startX + 100,startY + 30,{steps:8});
  await page.mouse.up();
  await sleep(300);
  check(both.every(c => {
    const r = c.snapshot.duo.night.explore.out[guest.seat];
    return r.cell === campus.HOME && r.target === undefined;
  }));
  await page.locator(".map-follow").click();
  await overview(guest);
  await mapClick(guest,campus.FINDS[3].at);
  await page.locator('.go-home[data-guide="true"]').waitFor();
  check(both.every(c => !kit(c).parts));
  await capture(page,"components");
  await page.locator(".go-home").click();
  await until(() => both.every(c => c.inDorm && kit(c).parts === 1));
  pass();
  step = "房主用搭档带回的组件升级，刷新保留等级，已完成引导不重复";
  await host.page.locator(".night-layout").click();
  await host.page.locator('[data-fixture="'+key+'"]').click();
  await host.page.locator(".upgrade-relic").click();
  await until(() => both.every(c => kit(c).levels[key] === 2 && !kit(c).parts));
  check(both.every(c=>c.snapshot.duo.night.fixtures[key]===fixture));
  await host.page.locator(".back-to-room").click();
  const before = guest.welcomes;
  await page.reload();
  await guest.canvas.waitFor();
  await until(() => guest.welcomes > before && kit(guest).levels[key] === 2);
  await page.locator(".night-mirror").click();
  await page.locator(".relic-list").filter({hasText:"Lv2"}).waitFor();
  await capture(page,"relics");
  await page.locator(".dismiss").click();
  pass();
  step = "建造矿石机后下床产金，守家提示双端可见";
  const build = async kind => {
    await page.locator(".night-layout").click();
    await page.locator(".floor-grid .secondary[data-cell]").last().click();
    await page.locator(".build-option-"+kind+":enabled").click({timeout:35000});
    await until(() => both.every(c => d(c).buildings.some(b => b.kind === kind)));
  };
  await build("console");
  if (!mines(guest)) await build("mine");
  await page.locator(".leave-bed").click();
  await page.locator(".explore-panel").waitFor();
  check(await page.locator('[data-guide="true"]').count() === 0);
  await host.page.locator(".sortie[data-safe=false]").waitFor();
  const start = guest.elapsed, gold = wallet(guest);
  await until(() => both.every(c => c.elapsed >= start + 2));
  check(both.every(c => wallet(c) >= gold + mines(c)*(c.elapsed-start) && wallet(c) <= gold + 2*mines(c)*(c.elapsed-start) && c.deltas > 10 && !c.errors));
  await page.locator(".go-home").click();
  await until(() => both.every(c => c.inDorm));
  pass();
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

  step = "双方在 3 秒内释放技能并触发合击";
  if (host.snapshot.interLeft) await host.page.locator(".rush-wave").click();
  await until(() => both.every(c => c.snapshot.ghosts.length));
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
  const both = [host, guest];
  step = "首波进入战斗后等待结算";
  if (!host.snapshot.duo.run.last && host.snapshot.interLeft) {
    await host.page.locator(".rush-wave").click();
    await until(()=>both.every(c=>!c.snapshot.interLeft));
  }
  if (host.snapshot.wave === 1 && !host.snapshot.interLeft)
    await until(() => both.every(c => c.snapshot.interLeft || c.snapshot.wave===2), 85000);
  step = "第二波开波后同步选项";
  if (host.snapshot.interLeft) await host.page.locator(".rush-wave").click();
  await until(() => both.every(c => c.team.offer?.wave === 2));
  const offer = host.team.offer;
  check(offer.seat === guest.team.offer.seat && new Set(offer.choices).size === 3);
  check(offer.choices.join() === guest.team.offer.choices.join());
  const chooser = host.seat === offer.seat ? host : guest;
  const partner = chooser === host ? guest : host;
  step = "两端主动展开强化，只有轮到的玩家能选择";
  for (const c of both) await c.page.locator(".boon-toggle").click();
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
  step = "记录保留已选强化";
  for (const c of both) {
    await c.page.locator(".journal-toggle").click();
    await c.page.locator(".history-picks").filter({hasText:name}).waitFor();
    await c.page.locator(".journal-toggle").click();
  }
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
  const initial = buildings(host).length;
  step = "窄屏建游戏机并搬迁，双端同步共享闪电";
  await tile(guest.page, 10);
  await capture(guest.page, "shop");
  await guest.page.locator(".build-option-console:enabled").click();
  await until(() => both.every(c => buildings(c).some(b => b.kind === "console" && b.x === 34 && b.y === 18)));
  await tile(guest.page, 10);
  await guest.page.locator(".relocate").click();
  await guest.page.locator('[data-cell="9"]').click();
  await until(() => both.every(c => buildings(c).some(t => t.kind === "console" && t.x === 30 && t.y === 18) &&
    c.snapshot.dorms[0].lightning > 0));
  pass();

  const open = async (c, count) => {
    step = "点击墙上宝箱，确认第 " + count + " 盒";
    await c.page.getByRole("button", { name: "看门" }).click();
    await sleep(150);
    const point = await c.canvas.evaluate(canvas => {
      const r = canvas.getBoundingClientRect();
      return { x: r.width * (.5 + 90 / canvas.width), y: r.height * 135 / canvas.height };
    });
    const before = buildings(c).length;
    const rect = await c.canvas.boundingBox();
    if (count === 1) {
      await c.page.mouse.move(rect.x + point.x, rect.y + point.y);
      await c.page.mouse.down();
      await c.page.mouse.move(rect.x + point.x - 20, rect.y + point.y);
      await c.page.mouse.up();
      check(!await c.page.locator("dialog[open]").count());
      await c.page.getByRole("button", { name: "看门" }).click();
      await sleep(100);
    }
    await c.canvas.click({ position: point });
    const popup = c.page.locator("dialog[open]");
    await popup.filter({ hasText: "补给盲盒" }).waitFor();
    check(JSON.stringify(rect) === JSON.stringify(await c.canvas.boundingBox()));
    check(night(c).seats[c.seat].boxes === count - 1);
    if (count === 1) await capture(c.page, "box");
    await popup.locator(".open-supply:enabled").click({ timeout: 45000 });
    await until(() => both.every(t => night(t).seats[c.seat].boxes === count && buildings(t).length === before + 1));
    check(night(host).seats[c.seat].prize === night(guest).seats[c.seat].prize);
    const b = buildings(host).at(-1);
    check(["mine","turret"].includes(b.kind) && b.builtBy === c.seat && b.level === 1);
  };
  // 先验窄屏真实点击，再由房主独立开四盒。
  await open(guest, 1);
  for (const i of [1, 2, 3]) await open(host, i);
  step = "每次从场景开出炮塔或矿石机，第三盒保底奇物，进度独立";
  check(both.every(c => night(c).mirror === 1 && night(c).seats[guest.seat].boxes === 1));
  pass();

  let extra = 0;
  if (!buildings(host).some(b=>b.kind==="turret")) {
    await host.page.locator(".night-layout").click();
    const free = host.page.locator(".floor-grid .secondary[data-cell]");
    if (await free.count() <= 1) {
      const mine=buildings(host).find(b=>b.kind==="mine" && b.builtBy===host.seat);
      const count = buildings(host).length;
      const index = [[31,16],[33,16],[30,16],[34,16],[31,17],[33,17],[30,17],[34,17],[30,18],[34,18],[30,19],[34,19]]
        .findIndex(([x,y])=>x===mine.x && y===mine.y)+1;
      await host.page.locator('[data-cell="'+index+'"]').click();
      await host.page.locator(".sell").click();
      await host.page.locator(".sell").click();
      await until(()=>buildings(host).length===count-1);
      extra--;
      await host.page.locator(".night-layout").click();
    }
    await free.first().click();
    await host.page.locator(".build-option-turret:enabled").click({timeout:30000});
    await until(()=>both.every(c=>buildings(c).some(b=>b.kind==="turret")));
    extra++;
  }
  await pickBoon(host, guest);
  step = "搭档查看绯枝铃说明后启动，双方同步灼烧和冷却";
  const rect = await guest.canvas.boundingBox();
  await guest.page.locator(".night-mirror").click();
  await guest.page.locator("dialog[open]").filter({ hasText: "3% 加 6" }).waitFor();
  check(!night(guest).readyAt && JSON.stringify(rect) === JSON.stringify(await guest.canvas.boundingBox()));
  await guest.page.locator(".use-mirror:enabled").click();
  await until(() => both.every(c => night(c).treeUntil > c.elapsed && night(c).caster === guest.seat &&
    c.snapshot.ghosts.some(g => g.hp < g.maxHp)));
  await capture(guest.page, "mirror");
  check(both.every(c => night(c).readyAt === night(host).readyAt));
  pass();

  await open(host, 4);
  step = "第四盒另送全队改造，此局不能再开，没有补货倒计时或价格";
  check(night(host).mods.length === 1 && night(host).mods[0] === night(guest).mods[0]);
  const opened = host.elapsed, slot = night(host).fixtures.mirror;
  const done = async () => {
    check(both.every(c=>night(c).seats[host.seat].nextBoxAt===undefined && night(c).seats[host.seat].boxes===4));
    await host.page.getByRole("button",{name:"看门"}).click();
    await sleep(150);
    const point = await host.canvas.evaluate(canvas=>{
      const r=canvas.getBoundingClientRect();
      return {x:r.width*(.5+90/canvas.width),y:r.height*135/canvas.height};
    });
    await host.canvas.click({position:point});
    await host.page.locator(".supply-done").filter({hasText:"本局已开完 4/4"}).waitFor();
    check(!await host.page.locator(".open-supply").count());
    await host.page.locator(".dismiss").click();
  };
  await done();
  check(Object.keys(night(host).fixtures).length===4);
  pass();

  step = "奇物进化保留冷却，刷新保留装备、建筑和 AI 支援";
  const cooldown = night(guest).readyAt;
  await guest.page.locator(".night-mirror").click();
  await guest.page.locator(".night-evolve:enabled").click({ timeout: 30000 });
  await until(() => both.every(c => night(c).mirror > 1 && night(c).readyAt === cooldown));
  await guest.page.locator(".night-mirror").click();
  const name = night(guest).mirror === 3 ? "焰蕊星灯" : "流萤花冠";
  await guest.page.locator("dialog[open] h2").filter({ hasText: name }).waitFor();
  await capture(guest.page, "evolved");
  await guest.page.locator(".dismiss").click();
  const welcome = guest.welcomes;
  await guest.page.reload();
  await guest.canvas.waitFor();
  await until(() => guest.welcomes > welcome && guest.inDorm);
  check(night(guest).mirror === night(host).mirror && night(guest).seats[host.seat].boxes === 4 &&
    night(guest).neighbors.length === 2 && buildings(guest).length === initial + 6 + extra && both.every(c => !c.errors));
  await guest.page.locator(".journal-toggle").click();
  await guest.page.locator(".night-record").waitFor();
  await capture(guest.page, "equipment");
  await guest.page.locator(".journal-toggle").click();
  pass();
  step = "等待超过 20 秒，进化格位和开盒终点保持";
  await until(()=>host.elapsed>opened+20,26000);
  check(both.every(c=>night(c).fixtures.mirror===slot && !c.errors));
  await done();
  pass();
  if (checkRescue) await rescueAndFinish(host, guest);
}

// 停止建造，自然等待破门、倒下与床毁，全程只用公开快照和 UI。
async function rescueAndFinish(host, guest) {
  const both = [host, guest];
  step = "房门从有耐久到自然破门，双端进入 8 秒危机期并显示床减伤 75%";
  check(both.every(c => c.doorHp > 0 && c.bedHp > 0));
  await until(() => both.every(c => c.doorHp === 0), 310000);
  check(both.every(c => c.status === "playing" && c.bedHp > 0 && c.inDorm &&
    c.team.crisisUntil === c.breachedAt + 8 && c.breachedAt === host.breachedAt));
  await Promise.all(both.map(c => c.page.locator(".duo-crisis").filter({ hasText: "床减伤 75%" }).waitFor()));
  await capture(guest.page, "breach");
  pass();

  const trace = () => console.log("rescue", host.elapsed, "wave", host.snapshot.wave,
    "rest", host.snapshot.interLeft, "bed", host.bedHp, "alive", host.humans.filter(p=>p.alive).length);
  trace();
  // 破门时本波可能即将结束。清场后需等休整，再等新一波穿过炮火走到床前。
  step = "破门后等待一人自然倒下";
  try {
    await until(() => both.every(c => c.humans.filter(p => !p.alive).length === 1) ||
      both.some(c => c.status === "ended"), (BATTLE * 2 + REST) * 1000);
  } finally { trace(); }
  check(both.every(c => c.humans.filter(p => !p.alive).length === 1));
  step = "倒下方仍可施法，技能进入冷却";
  const helper = both.find(c => c.humans.some(p => p.id === c.selfId && p.alive));
  const fallen = both.find(c => c !== helper);
  check(helper && fallen && both.every(c => c.status === "playing" && c.bedHp > 0 && c.team.revives === 2));
  await fallen.page.locator(".duo-crisis").filter({ hasText: "你已倒下" }).waitFor();
  check(await fallen.page.locator(".duo-revive").count() === 0);
  await fallen.page.locator(".duo-skill").click();
  await until(() => helper.team.readyAt[fallen.team.skills[fallen.seat]] > helper.elapsed);
  step = "存活方救起搭档，双端同步剩余次数和护床状态";
  await helper.page.locator(".duo-revive").click();
  await until(() => both.every(c => c.team.revives === 1 && c.inDorm && c.humans.every(p => p.alive) &&
    c.team.bedShieldUntil > c.elapsed && c.team.stats[helper.seat].revives === 1 && !c.team.stats[fallen.seat].revives));
  await Promise.all(both.map(c => c.page.locator(".duo-skill-note").filter({ hasText: "护床" }).waitFor()));
  await capture(helper.page, "rescue");
  pass();

  step = "床毁才判负，双端结算表显示相同的收入、伤害、维修和救援";
  await until(() => both.every(c => c.status === "ended"), (BATTLE * 2 + REST) * 1000);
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
async function checkMarket(host, guest) {
  const both = [host,guest], run = c=>c.snapshot.duo.run, shop = c=>run(c).shops[guest.seat];
  const d = c=>c.snapshot.dorms[0], page = guest.page;
  const tile = async (c,slot) => {
    await c.page.locator(".night-layout").click();
    await c.page.locator('[data-cell="'+slot+'"]').click();
  };
  step = "标签页 A、B 分档，手机货架锁定后刷新不影响搭档";
  const data = await accountData(host);
  check(data.length === 2 && data[1].name==="月亮" && data[0].name!==data[1].name);
  check(both.every(c=>run(c).mix && c.snapshot.interLeft + c.elapsed === 40));
  const before = JSON.stringify(run(host).shops[host.seat]), first = shop(host).offers[0];
  await page.setViewportSize({width:320,height:568});
  check(await page.locator(".battle-gear .gear-slot").count()===2);
  await page.locator(".battle-gear .gear-slot").first().click();
  await page.locator(".open-shop").click();
  check(await page.locator(".team-slots .gear-slot").count()===4);
  await page.getByLabel("进货意向").selectOption("travel");
  await until(()=>both.every(c=>shop(c).focus==="travel"));
  await page.locator(".market-lock").first().click();
  await until(()=>both.every(c=>shop(c).locked===1));
  await page.locator(".reroll").click();
  await until(()=>both.every(c=>shop(c).rolls===1));
  check(both.every(c=>shop(c).offers[0]===first && JSON.stringify(run(c).shops[host.seat])===before));
  check(await page.locator(".market").evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.clientWidth<=innerWidth));
  const normal = shop(guest).offers.slice(1).find(k=>!rare(k));
  check(!normal || FOCUS.travel.items.includes(normal));
  await capture(page,"p12-market");
  pass();
  step = "320 像素宽查看完整图鉴，进货意向与锁货独立";
  await page.locator(".gear-book summary").click();
  check(await page.locator(".gear-book > div").count()===Object.keys(GOODS).filter(wearable).length);
  check(await page.locator(".market").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.locator(".gear-book summary").click();
  await page.locator(".market .dismiss").click();
  pass();

  step = "双端同步出售，重造使用新编号";
  await tile(host,1);
  await host.page.locator(".build-option-turret").click();
  await until(()=>both.every(c=>d(c).buildings.length===1));
  const id = d(host).buildings[0].id;
  await tile(host,1);
  const sale = host.page.locator(".sell");
  await sale.filter({hasText:"52金"}).click();
  await sale.filter({hasText:"确认出售"}).click();
  await until(()=>both.every(c=>d(c).buildings.length===0));
  await tile(host,1);
  await host.page.locator(".build-option-turret").click();
  await until(()=>both.every(c=>d(c).buildings.length===1 && d(c).buildings[0].id!==id));
  pass();

  step = "手机刷新保留 B 席和锁货，提前开波各获金币，消费幂等";
  const prev = guest.welcomes;
  await page.reload();
  await until(()=>guest.welcomes > prev && guest.inDorm);
  check(shop(guest).locked===1 && shop(guest).focus==="travel" && await page.evaluate(()=>sessionStorage.getItem("couplegame.account")==="B"));
  await page.locator(".rush-wave").click();
  await until(()=>both.every(c=>run(c).early>0 && !c.snapshot.interLeft && c.snapshot.ghosts.length));
  step = "抢开后主机升塔";
  await tile(host,1);
  await host.page.locator(".upgrade-building:enabled").click();
  await until(()=>both.every(c=>d(c).buildings[0].level===2));
  await host.page.locator(".back-to-room").click();
  step = "搭档建炮";
  await tile(guest,2);
  await page.locator(".build-option-turret:enabled").click();
  await until(()=>both.every(c=>d(c).buildings.length===2));
  await page.locator(".open-market").click();
  step = "锁货重连与开波后正常购买，货位只消费一次";
  // 先靠自然入账等待可以买的货品，货架全为高价品时再付费刷新。
  for (let i=0; i<2 && !await page.locator(".market-buy:enabled").count() &&
      !shop(guest).offers.some(k=>["cell","gun","rig","surge","scrap","vault"].includes(k)); i++) {
    const previousRevision = shop(guest).revision;
    await page.locator(".reroll:enabled").click();
    await until(()=>shop(guest).revision!==previousRevision);
  }
  const rev = shop(guest).revision;
  await page.locator(".market-buy:enabled").first().click({timeout:33000});
  await until(()=>both.every(c=>shop(c).revision===rev+1 && shop(c).offers.includes(null)));
  await page.locator(".market .dismiss").click();
  pass();

  if (host.elapsed < host.snapshot.duo.waveStartedAt+35) {
    await tile(host,1);
    await host.page.locator(".upgrade-building:enabled").click({timeout:20000});
    await host.page.locator(".back-to-room").click();
  }
  step = "真实击杀首领，战报、速杀、掉落、下一波货架与强化同步";
  await until(()=>both.every(c=>c.snapshot.ghosts.some(g=>!g.summonKind) || run(c).last),46000);
  await page.locator(".duo-skill").click();
  await until(()=>both.every(c=>run(c).last?.wave===1),43000);
  check(both.every(c=>run(c).last.defeated && run(c).last.speed && run(c).last.drops && run(c).last.early &&
    !shop(c).rolls && c.snapshot.interLeft && !c.errors));
  check(JSON.stringify(run(host).last)===JSON.stringify(run(guest).last));
  await page.locator(".wave-cue .wave-result").waitFor();
  await capture(page,"p12-receipt");
  pass();
  await pickBoon(host, guest);
  await swapGear(host, guest);
}

// 两个真实钱包与正常床收入，刷新或换波后重新读取货架。不指定随机结果。
async function swapGear(host, guest) {
  const both = [host, guest], page = guest.page;
  const shop = c => c.snapshot.duo.run.shops[guest.seat];
  const wallet = c => c.humans.find(p=>p.id===c.selfId).coins;
  step = "混搭换装前升床，两端同时查看效果";
  for (const [level, price] of [[1,80],[2,180]]) {
    if (wallet(host)<price) break;
    await host.page.locator(".upgrade-bed").click();
    await until(()=>both.every(c=>c.bedLevel===level+1));
  }
  for (const c of both) await c.page.locator(".open-market").click();
  step = "自然收入购满两格，手机对比换装，全队同步移除旧效果";
  const deadline = performance.now()+125000;
  while (performance.now()<deadline) {
    const {gear,offers,revision,rolls} = shop(guest);
    const options = offers.filter(k=>k && wearable(k) && !rare(k));
    const choice = options.sort((a,b)=>GOODS[a].cost-GOODS[b].cost)[0];
    if (!choice) {
      if (wallet(guest)>=45+35*rolls) {
        await page.locator(".reroll").click();
        await until(()=>both.every(c=>shop(c).revision>revision));
      } else await sleep(200);
      continue;
    }
    if (wallet(guest)<GOODS[choice].cost) { await sleep(200); continue; }
    const card = page.locator('[data-good="'+choice+'"]');
    await card.locator(".market-buy").click();
    if (gear.length===2) {
      const swap = page.locator(".swap-gear");
      check(await swap.locator(".swap-old").count()===2 && await swap.locator(".swap-confirm").isDisabled());
      await swap.locator(".swap-old").last().click();
      await swap.locator(".swap-impact").filter({hasText:GOODS[gear[1]].name}).waitFor();
      await swap.locator(".swap-cancel").click();
      check(both.every(c=>shop(c).gear.join()===gear.join() && shop(c).revision===revision));
      await card.locator(".market-buy").click();
      await swap.locator(".swap-old").first().click();
      await swap.locator(".swap-impact").filter({hasText:"保留 "+GOODS[gear[1]].name}).waitFor();
      check(await page.locator(".market").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await capture(page,"p12-swap");
      check(await swap.locator(".swap-confirm").evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
      await swap.locator(".swap-confirm").click();
    }
    await until(()=>both.every(c=>shop(c).gear.includes(choice)));
    for (const c of both) await c.page.locator('[data-equipped="'+choice+'"]').waitFor();
    if (gear.length===2) {
      check(both.every(c=>!c.errors && shop(c).gear.join()=== [choice,gear[1]].join()));
      for (const c of both) await c.page.locator('[data-equipped="'+gear[0]+'"]').waitFor({state:"detached"});
      await page.locator(".market .dismiss").click();
      const gearBar=page.locator(".battle-gear .gear-slot");
      check((await gearBar.first().innerText()).includes(GOODS[choice].name));
      await gearBar.first().click();
      await page.locator(".gear-details").filter({hasText:GOODS[choice].name}).waitFor();
      await capture(page,"worn");
      pass();
      return;
    }
  }
  throw new Error(step);
}

async function defend(host, guest) {
  const both = [host, guest], dorm = c => c.snapshot.dorms[0];
  const positions = [[31,16],[33,16],[30,16],[34,16],[31,17],[33,17],[30,17],[34,17],[30,18],[34,18],[30,19],[34,19]];
  const locate = slot => dorm(host).buildings.find(b=>b.x===positions[slot-1][0] && b.y===positions[slot-1][1]);
  const plan = [
    [1,"turret",80], [11,"console",200], [12,"generator",120], [2,"turret",80], [3,"laser",200],
    [5,"frost",110], [10,"repair",100], [4,"laser",200], [6,"laser",200], [7,"laser",200],
    [8,"mine",0], [9,"mine",0],
  ];
  const gear = ["scope","spikes","spring","magazine"];
  const wallet = c => c.humans.find(p=>p.id===c.selfId).coins;
  const run = c => c.snapshot.duo.run;
  const market = c => run(c).shops[c.seat];
  async function purchase(c) {
    const shop = market(c), rev = shop.revision, owned = run(c).shops.flatMap(t=>t.gear);
    if (shop.gear.length===2) return false;
    const i = shop.offers.findIndex(k=>gear.includes(k) && !owned.includes(k));
    if (i<0 && (shop.rolls>=3 || wallet(c)<850)) return false;
    step = "市集组装流派，第 " + host.snapshot.wave + " 波";
    await c.page.locator(".open-market").click();
    if (i>=0) {
      const key = shop.offers[i];
      await c.page.locator('[data-good="'+key+'"] .market-buy').click();
      await until(()=>both.every(t=>run(t).shops[c.seat].gear.includes(key)));
      await c.page.locator('[data-equipped="'+key+'"]').waitFor();
    } else {
      const next = gear.find(k=>!owned.includes(k));
      const focus = Object.keys(FOCUS).find(k=>FOCUS[k].items.includes(next));
      if (focus && focus!==shop.focus) {
        await c.page.getByLabel("进货意向").selectOption(focus);
        await until(()=>market(c).focus===focus);
      }
      await c.page.locator(".reroll").click();
      await until(()=>market(c).rolls>shop.rolls && market(c).revision>rev);
    }
    await c.page.locator(".market .dismiss").click();
    return true;
  }
  async function act(c) {
    const d = dorm(c), coins = wallet(c), {doorLevel:L,bedLevel:B} = d;
    const { page } = c;
    if (!c.humans.find(p=>p.id===c.selfId).alive) return;
    const boss = c.snapshot.ghosts.some(g=>!g.summonKind);
    const skill = c.team.skills[c.seat];
    if (boss && c.team.readyAt[skill]<=c.elapsed && c.elapsed-c.snapshot.duo.waveStartedAt>=44 &&
        (skill==="rapid" || d.doorHp<d.doorMaxHp*.7)) {
      await page.locator(".duo-skill").click();
      return;
    }
    if (d.doorHp && (d.doorHp<d.doorMaxHp*.68 || L<Math.min(16,Math.max(1,c.snapshot.wave*2-1))) &&
        coins>=150*L+30*Math.max(0,L-3)**2 && d.lightning>=8*(L-2)) {
      step = "门升级至 " + (L+1);
      await page.locator(".upgrade-door").click();
      return until(()=>both.every(t=>dorm(t).doorLevel===L+1));
    }
    if (B<5 && coins>=[80,180,400,900][B-1] && d.lightning>=8*(B-2)) {
      step = "升床至 " + (B+1);
      await page.locator(".upgrade-bed").click();
      return until(()=>both.every(t=>t.bedLevel===B+1));
    }
    if (boss && c.snapshot.duo.night.mirror && c.snapshot.duo.night.readyAt<=c.elapsed) {
      await page.locator(".night-mirror").click();
      await page.locator(".use-mirror").click();
      await until(()=>both.every(t=>t.snapshot.duo.night.readyAt>t.elapsed));
      return;
    }
    if (coins>=400 && await purchase(c)) return;
    if (c===host && c.snapshot.wave>1 && coins<450 && d.doorHp>d.doorMaxHp*.7) return;
    if (c===guest && locate(1) && !locate(11) && coins<200) return;
    const options = plan.map(([slot,kind,base])=>({slot,kind,base,lv:locate(slot)?.level??0}))
      .filter(({kind,base,lv})=> lv<5 && coins>=base*[1,1,2,7,18][lv] &&
        (kind==="mine" ? d.lightning>=[20,20,45,90,160][lv] : kind==="console" || d.lightning>=8*(lv-2)))
      .sort((a,b)=>a.lv-b.lv);
    if (!options.length) return;
    const {slot,kind,lv} = options[0];
    step = "地板 " + slot + " 建造或升级 " + kind + " 到 " + (lv+1);
    await page.locator(".night-layout").click();
    await page.locator('[data-cell="'+slot+'"]').click();
    if (!lv) await page.locator(".build-option-"+kind).click();
    else {
      await page.locator(".upgrade-building").click();
      await page.locator(".back-to-room").click();
    }
    await until(()=>locate(slot)?.level===lv+1);
  }
  let last = -1, wave = 0;
  const seen = [], kills = [];
  while (wave<11) {
    step = "长局同步，第 " + wave + " 波，已过 " + last + " 秒";
    await until(()=>both.every(c=>c.elapsed>last && c.elapsed===host.elapsed || c.status==="ended"));
    last = host.elapsed;
    step = "第 " + wave + " 波 · 时钟和错误计数 " + both.map(c=>[c.elapsed,c.snapshot.wave,c.errors].join("/")).join(" ");
    check(last<1250 && both.every(c=>!c.errors && c.snapshot.wave===host.snapshot.wave));
    const report = run(host).last;
    if (report && report.wave>kills.length) kills.push(report.defeated);
    if (host.status==="ended") {
      step = "八波守夜成功，两个账号各结算一局";
      check(wave===8 && both.every(c=>["boss-defeated","dawn"].includes(c.endReason)));
      check(JSON.stringify(host.team.stats)===JSON.stringify(guest.team.stats));
      for (const c of both) await c.page.locator(".meta-reward b").waitFor();
      const data = await accountData(host);
      check(data.length===2 && data.every(row=>row.profile.games===1 && row.profile.stars>0 && row.profile.album.length===1));
      await capture(guest.page,"p12-win");
      console.log("win",host.endReason,last,host.snapshot.duo.path,"kills",kills.filter(Boolean).length);
      pass();
      step = "双端组装跨玩家的四件装备，蓄力和弹匣同步";
      check(gear.every(key=>run(host).shops.some(s=>s.gear.includes(key))));
      check(JSON.stringify(run(host).mix)===JSON.stringify(run(guest).mix));
      pass();
      step = "继续无尽，建筑、余额和装备保留";
      const ids=dorm(host).buildings.map(b=>b.id).join(), wallets=host.humans.map(p=>p.coins).join();
      const items=run(host).shops.flatMap(t=>t.gear).join();
      await guest.button("继续无尽").click();
      await until(()=>both.every(c=>c.snapshot.duo.endless && c.status==="playing"));
      check(both.every(c=>dorm(c).buildings.map(b=>b.id).join()===ids && c.humans.map(p=>p.coins).join()===wallets &&
        run(c).shops.flatMap(t=>t.gear).join()===items));
      pass();
    }
    if (host.snapshot.interLeft && (wave>0 ? host.snapshot.interLeft<=20 : last>=25)) {
      // 破门后房主也可能倒下。存活的在床席发起，双倒下时自然等到下一波。
      const caller = both.find(c=>c.humans.some(p=>p.id===c.selfId && p.alive && p.inBed));
      step = "第 " + (wave+1) + " 波 · " + (caller ? "在床席提前开波" : "等待自然开波");
      if (caller) {
        await caller.page.locator(".rush-wave").click();
        step = "提前开波后双方同步到第 " + (wave+1) + " 波";
        await until(()=>both.every(c=>!c.snapshot.interLeft));
      }
    }
    if (wave!==host.snapshot.wave && !host.snapshot.interLeft) {
      wave=host.snapshot.wave;
      seen.push(wave);
      console.log("wave",wave,"elapsed",last,"buildings",dorm(host).buildings.length,"door",host.doorHp,"gear",run(host).shops.flatMap(t=>t.gear).join("/"));
      if (wave===8) await capture(host.page,"late");
      if (wave===11) break;
    }
    if (host.team.offer) {
      const { seat, choices } = host.team.offer;
      const pick = ["double","ice","thorns","sleep","lastStand","sync","shelter","rally","supply"].find(b=>choices.includes(b));
      const chooser = both.find(c=>c.seat===seat);
      await chooser.page.locator(".boon-toggle").click();
      await chooser.page.locator(".duo-boon-choice").nth(choices.indexOf(pick)).click();
      await until(()=>both.every(c=>!c.team.offer));
    }
    for (const c of both) if (c.status==="playing") await act(c);
  }
  step = "无尽连续通过第 9 和 10 波，双端进入第 11 波";
  check(seen.join()==="1,2,3,4,5,6,7,8,9,10,11" && both.every(c=>c.snapshot.duo.endless && !c.errors));
  for (const c of both) await c.page.getByText("无尽 · 第 11 波").waitFor();
  await capture(host.page,"endless");
  pass();
}

async function run(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  context.setDefaultTimeout(15000);
  // 只验证应用提交给剪贴板的文本，不读写主机剪贴板。
  await context.addInitScript(() => {
    sessionStorage.setItem("couplegame.frameLimit", "60");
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
  if (checkRun || checkNight) {
    await guest.button("本地账号 B").click();
    await guest.page.getByLabel("玩家昵称").fill("月亮");
  }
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

  if (checkRun) return checkMarket(host,guest);
  if (checkRoutes) return routes(host, guest);
  if (checkPolish) return polish(host, guest);
  if (checkEvents) return events(host, guest);
  if (checkNight) return defend(host, guest);
  if (checkExplore) return explore(host, guest);
  step = "手机视口扩大，查看奇物说明、关闭、按 Esc 均不改变画布大小或位置";
  for (const [width, height] of [[320, 568], [375, 667], [390, 844]]) {
    await guest.page.setViewportSize({ width, height });
    await sleep(200);
    const rect = await guest.canvas.boundingBox();
    check(rect.width > width * .92 && rect.height > height * (height > 700 ? .43 : .22));
    const inspect = guest.page.locator(".night-mirror");
    await inspect.click();
    const popup = guest.page.locator("dialog[open]");
    await popup.filter({ hasText: "绯枝铃" }).waitFor();
    check(JSON.stringify(rect) === JSON.stringify(await guest.canvas.boundingBox()));
    check(await guest.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 &&
      document.documentElement.scrollHeight <= innerHeight + 1));
    console.log("viewport", width, height, "canvas", rect.width, rect.height);
    if (width === 390) await capture(guest.page, "item-info");
    if (width === 320) await guest.page.keyboard.press("Escape");
    else await popup.locator(".dismiss").click();
    await popup.waitFor({ state: "hidden" });
    check(JSON.stringify(rect) === JSON.stringify(await guest.canvas.boundingBox()));
  }
  pass();

  step = "走路拾取、一人选房自动同住，窄屏同步床铺升级收入";
  await host.page.locator(".upgrade-bed").click();
  await until(() => host.bedLevel === 2 && guest.bedLevel === 2);
  const n = guest.snapshot.duo.night;
  const from = 3 + Math.max(0, 4 - n.widths[n.room]) + mines(guest);
  await guest.page.locator(".duo-bed-up").filter({ hasText: "+" + from + " → +" + (from + 2) }).waitFor();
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
