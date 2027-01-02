/**
 * node scripts/measure_performance.mjs [http://127.0.0.1:8787] [--quick] [--stress [--rush] [--pan] [--low] [--screenshots]]
 * CG_BROWSER_CHANNEL=chrome (default msedge), or CG_BROWSER_PATH for Chromium.
 * Two independent headless contexts. rAF timing measures browser frame callbacks,
 * not presented GPU frames. The mobile client is a viewport/touch simulation.
 */
import { reader } from "./replica.mjs";
import { probe, runStress } from "./stress.mjs";
import { chromium } from "playwright-core";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const low = args.includes("--low");
const stress = args.includes("--stress");
const quick = args.includes("--quick");
// 8 秒发育期内先完成真实升级、建塔与同步，再采样。首波战斗沿用 P1 时长。
const sampleMs = { preparation: quick ? 1500 : 4000, battle: 7200 };
let step = "validate local URL";

function localOrigin() {
  const positionals = args.filter((arg) => !["--quick", "--stress", "--screenshots", "--low", "--rush", "--pan"].includes(arg));
  const url = new URL(positionals[0] ?? "http://127.0.0.1:8787");
  if (positionals.length > 1 || !["http:", "https:"].includes(url.protocol)
    || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("Expected a loopback origin");
  }
  return url.origin;
}

async function until(check, limitMs = 8000) {
  const end = performance.now() + limitMs;
  while (!check()) {
    if (performance.now() >= end) throw new Error("Timed out");
    await sleep(60);
  }
}

async function client(browser, origin, mobile) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const page = await browser.newPage({
    viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 3 : 1,
  });
  // 只限制本次测试的游戏循环，采样使用浏览器原始 rAF 和真实时钟。
  await page.addInitScript(() => sessionStorage.setItem("couplegame.frameLimit", "60"));
  if (stress) await probe(page);
  if (low && mobile) await page.addInitScript(() => Object.defineProperty(navigator, "hardwareConcurrency", { value: 2 }));
  page.setDefaultTimeout(10000);
  const c = { page, mobile, viewport, errors: 0, states: 0, bytes: 0, deltas: 0 };
  page.on("pageerror", () => { c.errors++; });
  page.on("websocket", (socket) => {
    const decode = reader();
    socket.on("framereceived", ({ payload }) => {
      if (payload === "pong") return;
      let packet;
      try { packet = JSON.parse(payload.toString()); } catch { return; }
      if (packet.type === "welcome") c.selfId = packet.selfId;
      try { packet.state = decode(packet); } catch { c.errors++; return; }
      if (!packet.state) return;
      c.state = packet.state;
      if (packet.type === "delta") c.deltas++;
      c.states++;
      c.bytes += Buffer.byteLength(payload);
      const { roomId, players, dorms, status, interLeft, duo, ghosts } = packet.state;
      const player = players.find(p => p.id === c.selfId);
      c.room = roomId;
      c.inBed = duo && player?.dormId === "duo" && player.inBed;
      c.bedLevel = dorms[0].bedLevel;
      c.turretId = dorms[0].buildings.find(b => b.kind === "turret" && b.x === 31 && b.y === 16)?.id;
      c.phase = status === "playing" ? (interLeft > 0 ? "preparation" : "battle") : status;
      c.ghosts = ghosts.length;
    });
  });
  await page.goto(origin);
  await page.locator(".connect-card button").first().waitFor();
  await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length > 0);
  c.startup = await page.evaluate(() => {
    const [nav] = performance.getEntriesByType("navigation");
    const resources = performance.getEntriesByType("resource");
    return {
      firstContentfulPaintMs: Math.round(performance.getEntriesByName("first-contentful-paint")[0].startTime),
      domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd),
      phaserRequested: resources.some(r => /\/phaser-/.test(r.name)),
      loadMs: Math.round(nav.loadEventEnd),
      transferBytes: [nav, ...resources].reduce((total, entry) => total + entry.transferSize, 0),
    };
  });
  return c;
}

// Keep lobby actions separate so the same scene can be compared across UI changes.
async function enterMatch([host, guest]) {
  await host.page.getByRole("button", { name: "邀请搭档一起玩" }).click();
  await until(() => host.room);
  if (!host.startup.phaserRequested && !stress) {
    await host.page.waitForFunction(() => performance.getEntriesByType("resource").some(r => /\/phaser-/.test(r.name)));
    host.startup.warmedInLobby = true;
  }
  // 房号备用入口与邀请链接走相同握手。保留 guest 的首次导航以对比首屏。
  await guest.page.getByRole("button", { name: "输入房间号" }).click();
  await guest.page.getByLabel("房间号", { exact: true }).fill(host.room);
  await guest.page.getByRole("button", { name: "一起守夜" }).click();
  await until(() => guest.selfId && guest.selfId !== host.selfId && guest.room === host.room);
  // 空手入房，保持与 P5 同一床、塔样本。
  await host.page.locator(".enter-loft").click();
  await until(() => host.inBed && guest.inBed);
}

async function touchRoom(guest) {
  const { page } = guest;
  const canvas = page.locator(".game-stage canvas");
  const rect = await canvas.boundingBox();
  const size = await canvas.evaluate(c => ({ width: c.width, height: c.height }));
  const tap = (x, y) => canvas.tap({ position: {
    x: rect.width * x / size.width,
    y: rect.height * (1 + (y - 360) / size.height),
  } });
  step = "drag to west wall, no accidental selection";
  const cdp = await page.context().newCDPSession(page);
  const send = (type, at) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{
    x: rect.x + rect.width * at, y: rect.y + rect.height * .6,
  }] : [] });
  await send("touchStart", .2);
  for (let i = 1; i <= 8; i++) await send("touchMove", .2 + .09 * i);
  await send("touchEnd");
  await cdp.detach();
  await sleep(100);
  if (await page.locator(".back-to-room").count()) throw Error("drag selected a pad");
  const night = guest.state.duo.night;
  const width = night.widths[night.room];
  if (!night.blind || width < 2 || width > 5) throw Error("invalid room");
  step = "tap outer west pad after drag";
  await tap(318 - width * 42, 319);
  await page.getByText((width * 8 - 5) + " 号位 · 选择建筑", { exact: true }).waitFor();
  await page.locator(".back-to-room").click();
  step = "return to bed and tap visible pillow";
  await page.getByRole("button", { name: "看门" }).click();
  await sleep(100);
  await canvas.tap({ position: { x: rect.width * .5, y: rect.height * 138 / size.height } });
  await page.locator('.upgrade-door[data-selected="true"]').waitFor();
  await page.getByRole("button", { name: "看床" }).click();
  await sleep(100);
  await tap(size.width / 2, 304);
  await page.locator('.upgrade-bed[data-selected="true"]').waitFor();
  step = "touch scene chest without consuming or resizing";
  await tap(size.width / 2 + 90, 135);
  const dialog = page.locator("dialog[open]");
  await dialog.locator(".open-supply").waitFor();
  if (JSON.stringify(rect) !== JSON.stringify(await canvas.boundingBox())) throw Error("canvas resized");
  await dialog.locator(".dismiss").tap();
  await dialog.waitFor({state:"hidden"});
  if (guest.state.duo.night.seats.some(seat => seat.boxes)) throw Error("unexpected purchase");
  console.log("mobile canvas", rect.width, rect.height, "logical", size.width, size.height, "room", width);
  await tap(size.width / 2 - 44, 187);
}

// 采样结束后再改变视口，以免影响首波数据。小屏必须能直接定位并触摸整只宝箱。
async function touchSmallScreens(guest) {
  const { page } = guest;
  const canvas = page.locator(".game-stage canvas");
  for (const [width, height] of [[320, 568], [375, 667]]) {
    step = "touch gate chest at " + width;
    await page.setViewportSize({ width, height });
    await page.waitForFunction(() => {
      const canvas = document.querySelector(".game-stage canvas");
      const rect = canvas.getBoundingClientRect();
      return rect.width <= innerWidth && Math.abs(canvas.width / canvas.height - rect.width / rect.height) < .02;
    });
    await page.getByRole("button", { name: "看门" }).tap();
    const rect = await canvas.boundingBox();
    const point = await canvas.evaluate(c => {
      const r = c.getBoundingClientRect();
      if (c.height < 163 || c.width / 2 < 122) throw Error("clipped chest");
      return { x: r.width * (.5 + 90 / c.width), y: r.height * 135 / c.height };
    });
    await canvas.tap({ position: point });
    const dialog = page.locator("dialog[open]");
    await dialog.locator(".open-supply:enabled").waitFor();
    if (JSON.stringify(rect) !== JSON.stringify(await canvas.boundingBox())) throw Error("canvas resized");
    await dialog.locator(".dismiss").tap();
    await dialog.waitFor({ state: "hidden" });
    if (guest.state.duo.night.seats.some(seat => seat.boxes) || guest.errors) throw Error("unexpected purchase or error");
    console.log("gate chest touch", width, height, "canvas", rect.width, rect.height);
  }
}

async function setupScene(clients) {
  step = "wait for both canvases";
  await Promise.all(clients.map((c) => c.page.locator(".game-stage canvas").waitFor()));
  await until(() => clients.every(c => c.inBed && c.phase === "preparation"));
  await sleep(700); // Allow Phaser to load the sprite atlas and attach its input handler.
  step = "upgrade shared bed and build one turret";
  const [host, guest] = clients;
  await host.page.locator(".upgrade-bed").click();
  await touchRoom(guest);
  step = "tap first tower on selected tile";
  await guest.page.locator(".build-option-turret").tap();
  step = "verify turret coordinates on both clients";
  await until(() => host.turretId && host.turretId === guest.turretId && clients.every(c => c.bedLevel === 2));
}

async function sample(c, phase) {
  const { states, bytes, deltas } = c;
  const t0 = performance.now();
  if (c.phase !== phase) throw new Error("Wrong phase");
  const timing = await c.page.evaluate((duration) => new Promise((resolve) => {
    const frames = [];
    let start, last;
    requestAnimationFrame(function frame(t) {
      start ??= t;
      if (last !== undefined) frames.push(t - last);
      last = t;
      if (t - start < duration) return requestAnimationFrame(frame);
      frames.sort((a, b) => a - b);
      resolve({
        rafFrames: frames.length,
        rafPerSecond: Number((frames.length * 1000 / (t - start)).toFixed(1)),
        p95FrameMs: Number(frames[Math.ceil(0.95 * frames.length) - 1].toFixed(2)),
        framesOver50Ms: frames.filter((ms) => ms > 50).length,
        visible: document.visibilityState === "visible",
      });
    });
  }), sampleMs[phase]);
  const elapsedMs = performance.now() - t0;
  if (c.phase !== phase || c.states === states || !timing.visible || c.errors) {
    throw new Error("Invalid sample");
  }
  return {
    device: c.mobile ? "mobile-emulation" : "desktop", viewport: c.viewport, ...timing,
    elapsedMs: Math.round(elapsedMs), statePackets: c.states - states, deltaPackets: c.deltas - deltas,
    stateBytesPerSecond: Math.round((c.bytes - bytes) * 1000 / elapsedMs),
    ghostsAtEnd: c.ghosts,
  };
}

async function benchmark(browser, origin) {
  step = "load two clients";
  const clients = await Promise.all([false, true].map((mobile) => client(browser, origin, mobile)));
  step = "create, join and start";
  await enterMatch(clients);
  await setupScene(clients);
  if (stress) {
    step = "stress and scene teardown";
    await until(() => clients.every(c => c.ghosts > 0), 47000);
    return runStress(clients, enterMatch, args.includes("--screenshots"), args.includes("--rush"), args.includes("--pan"));
  }
  const result = { browserVersion: browser.version(), scenario: "duo-bed-lv2-one-turret", frameLimit: 60, quick, sampleMs,
    startup: clients.map(c => ({ device: c.mobile ? "mobile-emulation" : "desktop", ...c.startup })),
  };
  for (const phase of quick ? ["preparation"] : ["preparation", "battle"]) {
    step = "wait for " + phase;
    if (phase === "battle") {
      await until(() => clients.every((c) => c.phase === phase && c.ghosts > 0), 47000);
      await sleep(1300);
    }
    step = "sample " + phase;
    result[phase] = await Promise.all(clients.map((c) => sample(c, phase)));
  }
  if (!quick) await touchSmallScreens(clients[1]);
  return result;
}

let browser, timer;
try {
  const origin = localOrigin();
  step = "launch browser (check CG_BROWSER_CHANNEL or CG_BROWSER_PATH)";
  browser = await chromium.launch({
    headless: true, timeout: 15000,
    ...(process.env.CG_BROWSER_PATH
      ? { executablePath: process.env.CG_BROWSER_PATH }
      : { channel: process.env.CG_BROWSER_CHANNEL || "msedge" }),
  });
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Deadline")), stress ? 160000 : quick ? 35000 : 85000);
  });
  const result = await Promise.race([benchmark(browser, origin), deadline]);
  console.log(JSON.stringify(result, null, 2));
} catch {
  // Playwright errors can include a full URL, local path or input value.
  console.error(JSON.stringify({ error: "Performance measurement failed", step }));
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  await browser?.close();
}
