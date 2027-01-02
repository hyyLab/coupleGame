// Used by --stress and --classic. Observe the built scene through WeakRefs without
// exporting debug state from production or keeping retired scenes alive.
import { setTimeout as sleep } from "node:timers/promises";

export async function probe(page) {
  await page.route("**/assets/*.js", async route => {
    const response = await route.fetch();
    const js = await response.text();
    await route.fulfill({ response, body: js.replace('super("board");',
      'super("board");window.boards.push(new WeakRef(this));') });
  });
  await page.addInitScript(() => {
    window.boards = [];
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        if (!new URL(this.url).pathname.startsWith("/api/rooms/")) return;
        window.roomSocket = this;
        this.addEventListener("message", e => {
          if (this.replay) e.stopImmediatePropagation();
        });
      }
    };
  });
}

// 在手机模拟端用真实触摸序列往返拖动，统计窗口中同时推进渲染回放。
async function swipe(page) {
  const cdp = await page.context().newCDPSession(page);
  const r = await page.locator(".game-stage canvas").boundingBox();
  const point = t => [{ x: r.x + r.width * (.5 + .39 * Math.sin(t)), y: r.y + r.height * (.5 + .38 * Math.cos(t)) }];
  const send = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", {type, touchPoints});
  await sleep(850);
  await send("touchStart", [{ x: r.x + r.width / 2, y: r.y + r.height / 2 }]);
  const start = performance.now();
  while (performance.now() - start < 6800) {
    await send("touchMove", point((performance.now() - start) / 440));
    await sleep(12);
  }
  await send("touchEnd", []);
  await cdp.detach();
}

async function stress({page, state, mobile}, rush, pan) {
  const measurement = page.evaluate(async ({base, rush, pan}) => {
    const scene = window.boards.at(-1).deref();
    const stage = scene.duoStage;
    const ws = window.roomSocket;
    ws.replay = true;
    // Only the local browser sees these frames. No time change or test API on the Worker.
    const s = structuredClone(base);
    const d = s.dorms[0];
    s.wave = 8;
    s.elapsed = 330;
    s.interLeft = 0;
    s.duo.waveStartedAt = 290;
    s.duo.team.rapidUntil = 400;
    d.bedLevel = 5;
    d.buildings = Array.from({length: 8}, (_, i) => ({
      ...d.buildings[0], id: "tower" + i, kind: ["turret", "frost", "laser", "turret"][i % 4],
      level: 5, x: [31, 33, 30, 34][i % 4], y: 16 + (i >> 2),
    }));
    if (rush) {
      // 只在本地合成回放固定为最大房，避免抽到小房而低估峰值。
      Object.assign(s.duo.night, { room: "loft", widths: { loft: 5 } });
      Object.assign(s.duo.night, { mods: ["chase","speed","power","side"], mirror: 3, treeUntil: 400 });
      for (const x of [29, 35]) for (const y of [16, 17]) {
        d.buildings.push({ ...d.buildings[0], x, y, id: "tower" + d.buildings.length });
      }
    }
    if (pan && rush) {
      // 摆满 36 座，保留中间入侵通道。
      const width = s.duo.night.widths.loft;
      for (let j = 2; j <= width; j++) for (const x of [32-j,32+j]) for (const y of [18,19]) {
        d.buildings.push({ ...d.buildings[0], x, y, id: "tower" + d.buildings.length });
      }
      for (let j = 4; j <= width; j++) for (const x of [32-j,32+j]) for (const y of [16,17]) {
        d.buildings.push({ ...d.buildings[0], x, y, id: "tower" + d.buildings.length });
      }
    }
    s.ghosts = Array.from({length: 12}, (_, i) => ({
      ...s.ghosts[0], treasure: i===2 ? "gold" : i===3 ? "chest" : undefined, id: "enemy" + i, path: "shade", level: 8, evolution: 6,
      x: 32, y: 14 - i % 3, hp: 5000, maxHp: 5000, mode: "attack",
      summonKind: !i ? null : i % 4 ? "imp" : "clone",
    }));
    const emit = () => ws.onmessage(new MessageEvent("message", { data: JSON.stringify({type:"state",state:s}) }));
    emit();
    await new Promise(r => setTimeout(r, 500));
    const identities = current => [current, current.room, current.image, ...(current.occupants?.values() ?? []),
      ...current.feedback.actors.values(), ...current.feedback.guns.values()];
    let previous = identities(stage);
    let rebuilds = 0, peak = 0, ticks = 0, lastDraw = stage.lastTime;
    let minX = stage.view.left, maxX = minX, minY = stage.view.top, maxY = minY;
    const frames = [], draws = [];
    const start = await new Promise(requestAnimationFrame);
    let last = start;
    while (last - start < 8000) {
      const t = await new Promise(requestAnimationFrame);
      frames.push(t - last);
      last = t;
      if (t - start >= (ticks + 1) * 250) {
        ticks++;
        s.elapsed++;
        d.doorHp -= 5;
        if (rush && !(ticks % 3)) s.duo.night.helper = { target: "enemy1", at: s.elapsed, amount: 4 };
        s.players.forEach((p, i) => { p.coins += 32; s.duo.team.stats[i].income += 32; });
        s.ghosts.forEach(g => { g.hp -= 26; });
        emit();
      }
      const current = scene.duoStage;
      const f = current.feedback;
      minX = Math.min(minX, current.view.left);
      maxX = Math.max(maxX, current.view.left);
      minY = Math.min(minY, current.view.top);
      maxY = Math.max(maxY, current.view.top);
      if (current.lastTime !== lastDraw) {
        draws.push(t);
        lastDraw = current.lastTime;
      }
      peak = Math.max(peak, f.effects.length);
      const snapshot = identities(current);
      if (snapshot.length !== previous.length || snapshot.some((obj,i) => obj !== previous[i])) {
        rebuilds++;
        previous = snapshot;
      }
    }
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const lastObjects = identities(scene.duoStage);
    if (lastObjects.length !== previous.length || lastObjects.some((obj,i) => obj !== previous[i])) rebuilds++;
    if (scene.duoStage.state.elapsed !== s.elapsed || scene.duoStage.state.dorms[0].doorHp !== d.doorHp ||
        scene.duoStage.state.players[0].coins !== s.players[0].coins) throw Error("stale replay");
    const p95 = a => +a.sort((x,y) => x-y)[Math.ceil(a.length * .95)-1].toFixed(2);
    const elapsed = last - start;
    return { ticks, peak, rebuilds, frameLimit: scene.game.frameLimit, sampledHz: stage.hz, mobileTier: stage.feedback.mobile, cachedFrames: stage.frames.size, travel: [maxX-minX,maxY-minY], low: stage.feedback.low, actors: stage.feedback.actors.size, guns: stage.feedback.guns.size,
      overlay: [stage.canvas.width,stage.canvas.height], objects: scene.children.length,
      rafPerSecond: +(frames.length * 1000 / elapsed).toFixed(1), p95FrameMs: p95(frames),
      framesOver50Ms: frames.filter(x => x > 50).length, drawsPerSecond: +(draws.length * 1000 / elapsed).toFixed(1),
      drawP95Ms: p95(draws.slice(1).map((t,i) => t - draws[i])), visible: !document.hidden };
  }, { base: state, rush, pan });
  const [result] = await Promise.all([measurement, mobile && pan && swipe(page)]);
  if (mobile && pan && result.travel.some(n => n < 50)) {
    console.error("touch travel below 50", result.travel);
    throw Error("touch drag failed");
  }
  const guns = pan && rush ? 36 : rush ? 12 : 8;
  if (result.frameLimit !== 60 || result.sampledHz > 60 || result.drawsPerSecond > 61 ||
      !result.visible || result.cachedFrames > 96 || result.ticks !== 32 || result.actors !== 12 || result.guns !== guns || result.rebuilds || !result.peak || result.peak > (result.low ? 16 : mobile ? 32 : 64)) {
    console.error("invalid sample", result);
    throw Error("invalid stress sample");
  }
  return { device: mobile ? "mobile" : "desktop", ...result };
}

export async function runStress(clients, enter, screenshots, rush, pan) {
  const samples = await Promise.all(clients.map(c => stress(c, rush, pan)));
  console.log(JSON.stringify({ stress: samples }));
  if (screenshots) for (const c of clients) await c.page.screenshot({
    path: ".wrangler/screenshots/p8-stress-" + (c.mobile ? "mobile" : "desktop") + ".png",
  });
  const sessions = await Promise.all(clients.map(c => c.page.context().newCDPSession(c.page)));
  const cycles = [];
  for (let i = 0; i < 5; i++) {
    if (i) {
      await enter(clients);
      for (const {page} of clients) await page.locator(".game-stage canvas").waitFor();
      await sleep(700);
    }
    const objects = await Promise.all(clients.map(c => c.page.evaluate(() => window.boards.at(-1).deref().children.length)));
    for (const c of clients) {
      await c.page.locator(".leave-duo").click();
      await c.page.locator(".connect-card").waitFor();
      c.room = c.selfId = c.state = undefined;
    }
    await sleep(600);
    cycles.push(await Promise.all(clients.map(async (c, j) => {
      await sessions[j].send("HeapProfiler.collectGarbage");
      const { jsEventListeners } = await sessions[j].send("Memory.getDOMCounters");
      const [live, canvas] = await c.page.evaluate(() => [
        window.boards.flatMap((w,i) => w.deref() ? [i] : []), document.querySelectorAll("canvas").length,
      ]);
      if (canvas || c.errors || objects[j] !== 2) throw Error("cycle failed");
      return { objects: objects[j], live, canvas, jsEventListeners };
    })));
  }
  const retained = cycles.some(pair => pair.some(c => c.live.length > 0));
  const growth = clients.some((_, j) => cycles.slice(1).every((pair, i) =>
    pair[j].jsEventListeners > cycles[i][j].jsEventListeners));
  console.log(JSON.stringify({ cycles }));
  if (retained || growth || samples.some(s => s.rebuilds)) throw Error("scene regression");
  return { retained, growth };
}
