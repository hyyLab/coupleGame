/**
 * node scripts/lobby_test.mjs [http://127.0.0.1:8787] [--screenshots] [--timeout]
 * 在同一 Edge 浏览器上下文中用两个标签页验证联机和双人宿舍。仅连接本机。
 */
import { chromium } from "playwright-core";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const screenshots = args.includes("--screenshots");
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
  const positionals = args.filter(arg => !["--screenshots", "--timeout"].includes(arg));
  const u = new URL(positionals[0] ?? "http://127.0.0.1:8787");
  check(positionals.length <= 1 && ["http:", "https:"].includes(u.protocol)
    && ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname)
    && !u.username && !u.password && !u.search && !u.hash && u.pathname === "/");
  return u.origin;
}

async function until(predicate) {
  const deadline = performance.now() + 15000;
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
  const c = {
    page, waiting: 0, welcomes: 0, errors: 0, countdown: new Set(),
    button: name => page.getByRole("button", { name }),
    canvas: page.locator(".game-stage canvas"),
  };
  page.on("pageerror", () => { c.errors++; });
  page.on("websocket", socket => {
    const url = new URL(socket.url());
    if (url.pathname !== "/api/match" && !url.pathname.startsWith("/api/rooms/")) return;
    if (url.searchParams.has("token") || url.searchParams.has("seat")) c.errors++;
    socket.on("framereceived", ({ payload }) => {
      if (payload === "pong") return;
      let packet;
      try { packet = JSON.parse(payload.toString()); } catch { c.errors++; return; }
      if (packet.type === "waiting") c.waiting++;
      if (packet.type === "timeout") c.timedOut = true;
      if (packet.type === "matched") c.matchedRoom = packet.roomId;
      if (packet.type === "welcome") {
        c.welcomes++;
        c.selfId = packet.selfId;
      }
      if (packet.type === "state") {
        const state = packet.state;
        c.room = state.roomId;
        c.status = state.status;
        c.matched = state.matched;
        c.humans = state.players.filter(p => !p.isAI);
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

async function verifyGame(a, b, matched) {
  await Promise.all([a.canvas.waitFor(), b.canvas.waitFor()]);
  check(a.room && a.room === b.room && a.selfId && b.selfId && a.selfId !== b.selfId);
  for (const c of [a, b]) {
    check(c.status === "playing" && c.inDorm && c.matched === matched && c.humans.length === 2);
    check(c.humans.every(p => p.connected) && c.humans.some(p => p.id === c.selfId));
    check([3, 2, 1].every(n => c.countdown.has(n)) && !c.errors);
    c.countdown.clear();
  }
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
  await verifyGame(host, guest, false);
  if (screenshots) await sleep(1200); // 等待 Phaser 首帧与贴图加载后再留图。
  await capture(guest.page, "game");
  pass();

  step = "双人自动同床，房主升级后窄屏搭档同步收到新等级";
  await host.page.locator(".upgrade-bed").click();
  await until(() => host.bedLevel === 2 && guest.bedLevel === 2);
  pass();

  step = "刷新恢复原玩家和正在进行的房间";
  const previous = { id: guest.selfId, welcomes: guest.welcomes, room: guest.room };
  await guest.page.reload();
  await guest.canvas.waitFor();
  check(guest.welcomes > previous.welcomes && guest.selfId === previous.id && guest.room === previous.room);
  check(guest.status === "playing" && guest.inDorm && guest.bedLevel === 2 && host.selfId !== guest.selfId);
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
  await until(() => host.humans.every(p => p.connected));
  check(guest.selfId === previous.id && guest.room === previous.room && guest.status === "playing");
  check(guest.inDorm && guest.bedLevel === 2 && !host.errors && !guest.errors);
  pass();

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
