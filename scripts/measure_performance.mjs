/**
 * node scripts/measure_performance.mjs [http://127.0.0.1:8787] [--quick]
 * CG_BROWSER_CHANNEL=chrome (default msedge), or CG_BROWSER_PATH for Chromium.
 * Two independent headless contexts. rAF timing measures browser frame callbacks,
 * not presented GPU frames. The mobile client is a viewport/touch simulation.
 */
import { chromium } from "playwright-core";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const quick = args.includes("--quick");
const sampleMs = quick ? 1500 : 7200;
let step = "validate local URL";

function localOrigin() {
  const positionals = args.filter((arg) => arg !== "--quick");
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
  page.setDefaultTimeout(10000);
  const c = { page, mobile, viewport, errors: 0, states: 0, bytes: 0 };
  page.on("pageerror", () => { c.errors++; });
  page.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => {
    if (payload === "pong") return;
    let packet;
    try { packet = JSON.parse(payload.toString()); } catch { return; }
    if (packet.type === "welcome") c.selfId = packet.selfId;
    if (packet.type !== "state" || !packet.state) return;
    c.states++;
    c.bytes += Buffer.byteLength(payload);
    const { roomId, players, dorms, status, pickLeft, ghosts } = packet.state;
    const player = players.find(p => p.id === c.selfId);
    c.room = roomId;
    c.x = player?.x;
    c.y = player?.y;
    c.inBed = player?.dormId === "dorm-6" && player.inBed;
    c.hasTurret = dorms.find((d) => d.id === "dorm-6")?.buildings.some((b) => b.kind === "turret");
    c.phase = status === "playing" ? (pickLeft > 0 ? "preparation" : "battle") : status;
    c.ghosts = ghosts.length;
  }));
  await page.goto(origin);
  await page.locator(".connect-card button").first().waitFor();
  await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length > 0);
  c.startup = await page.evaluate(() => {
    const [nav] = performance.getEntriesByType("navigation");
    const resources = performance.getEntriesByType("resource");
    return {
      firstContentfulPaintMs: Math.round(performance.getEntriesByName("first-contentful-paint")[0].startTime),
      domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd),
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
  // 房号备用入口与邀请链接走相同握手。保留 guest 的首次导航以对比首屏。
  await guest.page.getByRole("button", { name: "输入房间号" }).click();
  await guest.page.getByLabel("房间号", { exact: true }).fill(host.room);
  await guest.page.getByRole("button", { name: "一起守夜" }).click();
  await until(() => guest.selfId && guest.selfId !== host.selfId && guest.room === host.room);
}

async function chooseCell(c, x, y) {
  // v1: camera follows the player, clipped to a 36×22 view of a 64×48 map.
  const canvas = c.page.locator(".game-stage canvas");
  const rect = await canvas.boundingBox();
  const left = Math.max(0, Math.min(28, c.x - 18));
  const top = Math.max(0, Math.min(26, c.y - 11));
  const position = {
    x: rect.width * (x + 0.5 - left) / 36,
    y: rect.height * (y + 0.5 - top) / 22,
  };
  if (c.mobile) await canvas.tap({ position });
  else await canvas.click({ position });
}

async function setupScene(clients) {
  step = "wait for both canvases";
  await Promise.all(clients.map((c) => c.page.locator(".game-stage canvas").waitFor()));
  await sleep(1700); // Allow camera follow and sprite loading to settle.
  step = "enter dorm 302";
  await Promise.all(clients.map((c) => chooseCell(c, 39, 45)));
  await Promise.all(clients.map((c) => c.page.locator(".bed-btn").click()));
  await until(() => clients.every((c) => c.inBed));
  await sleep(1300);
  step = "build one turret";
  const guest = clients[1];
  await chooseCell(guest, 36, 44);
  await guest.page.locator(".build-option-turret").tap();
  await until(() => clients.every((c) => c.hasTurret));
  await sleep(500);
}

async function sample(c, phase) {
  const { states, bytes } = c;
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
  }), sampleMs);
  const elapsedMs = performance.now() - t0;
  if (c.phase !== phase || c.states === states || !timing.visible || c.errors) {
    throw new Error("Invalid sample");
  }
  return {
    device: c.mobile ? "mobile-emulation" : "desktop", viewport: c.viewport, ...timing,
    elapsedMs: Math.round(elapsedMs), statePackets: c.states - states,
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
  const result = { browserVersion: browser.version(), scenario: "v1-302-one-turret", quick, sampleMs,
    startup: clients.map(c => ({ device: c.mobile ? "mobile-emulation" : "desktop", ...c.startup })),
  };
  for (const phase of quick ? ["preparation"] : ["preparation", "battle"]) {
    step = "wait for " + phase;
    if (phase === "battle") {
      await until(() => clients.every((c) => c.phase === phase && c.ghosts > 0), 40000);
      await sleep(1300);
    }
    step = "sample " + phase;
    result[phase] = await Promise.all(clients.map((c) => sample(c, phase)));
  }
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
    timer = setTimeout(() => reject(new Error("Deadline")), quick ? 35000 : 85000);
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
