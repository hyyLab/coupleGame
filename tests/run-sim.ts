import { applyAction, createMatch, syncMovement, setSeed, tick } from "../worker/game";
import { BOXES, DUO_BUILDINGS, RELIC_KEYS, freeFloor, occupied, supplySpace, duoFloor, upgradePrice, type DuoKind } from "../src/game/duo";
import { campus, patrolDistance } from "../src/game/explore";
import { BOSS_AT, FOCUS, GOODS, equipped, evolved, rerollCost, type Focus, type Good } from "../src/game/run";
import type { ClientAction, DuoBoon, MatchState } from "../src/game/types";

export function room(seed: number, loot = false, mix = true, field = false) {
  const s = createMatch("PLAY", "duo");
  setSeed(s, seed);
  s.players = ["a", "b"].map(id => ({ id, name: id, connected: true, alive: true, ready: true }));
  applyAction(s, "a", { type: "start", night: true, blind: true, p9: true, p9b: true, p10: true, p12: true, mix, field });
  if (loot) {
    for (const i of [0, 1]) applyAction(s, s.players[i].id, { type: "pickup-loot", lootId: "hall-" + (4 + i) });
    for (let i = 1; i <= 8; i++) syncMovement(s, 200 * i);
  }
  applyAction(s, "a", { type: "check-in", room: "loft" }, 1600);
  for (let i = 9; i <= 36 && s.pickLeft; i++) syncMovement(s, 200 * i);
  return s;
}

const strategies = {
  economy: {
    gear: ["vein", "vault", "scope", "ice"], boons: ["sleep", "double", "ice"],
    plan: ["turret", "console", "mine", "generator", "laser", "repair", "turret", "frost", "mine", "laser"],
  },
  fire: {
    gear: ["scope", "ice", "prism", "vault"], boons: ["double", "ice", "sleep"],
    plan: ["turret", "console", "laser", "turret", "frost", "laser", "repair", "turret", "laser", "laser"],
  },
  defense: {
    gear: ["spikes", "ruby", "storm", "vault"], boons: ["thorns", "lastStand", "sleep"],
    plan: ["turret", "console", "repair", "repair", "mine", "repair", "generator", "repair", "mine"],
  },
  workshop: {
    gear: ["spring", "spikes", "ruby", "anvil"], boons: ["thorns", "sleep", "lastStand"],
    plan: ["turret", "console", "repair", "laser", "repair", "generator", "mine", "repair", "frost"],
  },
  volley: {
    gear: ["magazine", "dynamo", "scope", "vein"], boons: ["double", "sleep", "ice"],
    plan: ["turret", "console", "mine", "laser", "repair", "laser", "generator", "mine", "frost", "turret"],
  },
  winter: {
    gear: ["watch", "rime", "ice", "comet"], boons: ["ice", "double", "sync"],
    plan: ["turret", "console", "laser", "frost", "laser", "repair", "laser", "laser", "mine", "generator", "laser", "laser", "laser"],
  },
  scout: {
    gear: ["lantern", "vein", "spring", "magazine"], boons: ["sleep", "double", "lastStand"],
    plan: ["turret", "console", "mine", "repair", "laser", "generator", "repair", "frost", "laser", "mine"],
  },
} satisfies Record<string, {gear: Good[]; boons: DuoBoon[]; plan: DuoKind[]}>;
export type Style = keyof typeof strategies | "idle";

// 只读公开战况。每人 7 秒一次操作机会，抢修、主动技和花钱会互相挤占。
export type Trips = "stay" | "south" | "north" | "lantern";
function play(s: MatchState, style: Exclude<Style,"idle">, seat: 0|1, trips:Trips) {
  const { gear, boons, plan } = strategies[style];
  const duo = s.duo!, run = duo.run!, n = duo.night!, t = duo.team, shop = run.shops[seat];
  const d = s.dorms[0], p = s.players[seat], money = p.coins!;
  const act = (a: ClientAction) => applyAction(s, p.id, a, s.elapsed * 1000 + 6000);
  const { out, taken } = n.explore!;
  const runner = out[seat];
  if (runner) {
    if (!p.alive || runner.target !== undefined) return;
    const site = [3,2].find(i => !(taken & (1 << i)));
    const cell = runner.bag.length || site === undefined ? campus.HOME : campus.FINDS[site].at;
    return act({type:"explore-move",cell,wide:true});
  }
  if (style === "scout" && seat === 1 && p.alive && trips !== "stay" && s.interLeft >= 23 &&
      (trips !== "lantern" || equipped(run,"lantern"))) {
    const order = trips==="north" ? [0,1] : d.doorHp < d.doorMaxHp ? [3,2] : [2,3];
    const available = order.filter(i=>!(taken & (1<<i)));
    const site = available.find(i=>patrolDistance(n.explore!,i) > (s.wave>=7 ? 6 : 4)) ?? available[0];
    if (site !== undefined && run.expedition?.receipts[seat]?.wave !== (run.last?.wave ?? 0)+1)
      return act({type:"leave-bed",site});
  }
  if (t.offer?.seat === seat) {
    const choices = t.offer.choices;
    return act({type:"pick-boon", wave:s.wave, boon:boons.find(k => choices.includes(k)) ?? choices[0]});
  }
  const boss = s.ghosts.some(g => !g.summonKind);
  const skill = t.skills[seat];
  if (style === "winter" && !s.interLeft && !boss && s.elapsed - duo.waveStartedAt <= 18 &&
      s.ghosts.length && t.readyAt[skill] <= s.elapsed)
    return act({type:"skill",skill});
  if (boss && t.readyAt[skill] <= s.elapsed && s.elapsed - duo.waveStartedAt >= BOSS_AT + 8 &&
      (skill === "rapid" || d.doorHp < d.doorMaxHp * .72))
    return act({type:"skill", skill});
  if (!p.alive) return;
  const afford = (cost: {cost:number;bolt?:number}) => money >= cost.cost && d.lightning >= (cost.bolt ?? 0);
  const door = () => act({type:"upgrade-door",expectedLevel:d.doorLevel});
  const canDoor = d.doorHp && afford(upgradePrice("door",d.doorLevel,duo));
  if (canDoor && d.doorHp < d.doorMaxHp * .55) return door();
  if (boss && n.mirror && n.readyAt <= s.elapsed) return act({type:"mirror"});
  const free = freeFloor(d,duo);
  function build(kind: DuoKind) {
    const attack = ["turret","laser","frost"].includes(kind);
    const distance = (x:number,y:number) => (x-32)**2 + (y-15)**2;
    const at = free.sort((a,b) => (attack ? 1 : -1)*(distance(a.x,a.y) - distance(b.x,b.y)))[0];
    act({ type:"build",kind,x:at.x,y:at.y });
  }
  if (!d.buildings.some(b=>b.kind==="turret") && free.length && money >= 80) return build("turret");
  if (d.bedLevel < 5 && afford(upgradePrice("bed",d.bedLevel,duo)))
    return act({type:"upgrade-bed",expectedLevel:d.bedLevel});
  if (!d.buildings.some(b=>b.kind==="console") && free.length && money >= 200) return build("console");
  if (style === "winter" && free.length && money >= DUO_BUILDINGS.laser.cost &&
      d.buildings.filter(b=>b.kind==="laser").length<2) return build("laser");
  const wanted = gear.filter(k=>!equipped(run,k));
  const mixed = style === "workshop" || style === "volley" || style === "winter" || style === "scout";
  if (shop.gear.length < 2 && wanted.length) {
    const buy = wanted.find(k => shop.offers.includes(k) && money >= GOODS[k].cost);
    if (buy) return act({type:"market",op:"buy",slot:shop.offers.indexOf(buy),revision:shop.revision});
    if (!wanted.some(k=>shop.offers.includes(k)) && shop.rolls < 3 && money >= rerollCost(shop) + 400) {
      if (mixed) {
        const target = wanted[seat] ?? wanted[0];
        const focus = (Object.keys(FOCUS) as Focus[]).find(k => (FOCUS[k].items as Good[]).includes(target));
        if (focus && focus !== shop.focus) return act({type:"market",op:"focus",focus,revision:shop.revision});
      }
      return act({type:"market",op:"roll",revision:shop.revision});
    }
  }
  const count = n.seats[seat].boxes;
  const kit = n.explore!.p10!;
  const relic = RELIC_KEYS.find(k=>kit.levels[k] && kit.levels[k]<3 && kit.parts>=kit.levels[k]);
  if (relic && (style==="scout" || style==="winter") && !boss) return act({type:"upgrade-relic",relic,expectedLevel:kit.levels[relic]});
  const limit = style==="defense" ? 0 : seat===0 ? 4 : style==="winter" ? 0 : 1;
  if (free.length >= supplySpace(n,n.seats[seat]) && count < limit && afford(BOXES[count]))
    return act({type:"night-box",expected:count});
  if (n.mirror === 1 && n.treeUntil <= s.elapsed && money >= 120 && d.lightning >= 10)
    return act({type:"evolve-mirror"});
  if (canDoor && d.doorLevel < (style === "defense" || style === "workshop" ? 2*s.wave+1 : s.wave+1)) return door();
  const missing = plan.find((k,i)=>d.buildings.filter(b=>b.kind===k).length < plan.slice(0,i+1).filter(t=>t===k).length);
  if (free.length && missing && afford(DUO_BUILDINGS[missing])) return build(missing);
  function priority(k: DuoKind) {
    if (style === "workshop" && k==="repair" || style === "winter" && k==="laser" || style==="scout" && k==="mine") return -2;
    if (style === "economy" && k==="mine" || style==="defense" && k==="repair" || style==="fire" && k==="laser") return -2;
    return k==="console" || k==="frost" ? 2 : 0;
  }
  const b = d.buildings.filter(b=>b.level<5 && afford(upgradePrice(b.kind as DuoKind,b.level,duo)))
    .sort((a,b)=>priority(a.kind as DuoKind)+a.level-priority(b.kind as DuoKind)-b.level)[0];
  if (b) return act({type:"upgrade-building",x:b.x,y:b.y,expectedId:b.id,expectedLevel:b.level});
}

export function simulate(seed: number, style: Style, trips:Trips="lantern") {
  const s = room(seed, true, true, true), run = s.duo!.run!;
  const small = duoFloor(s.duo).length === 12;
  const stages = Array.from({length:3},()=>({away:0, deliveries:0, gold:0, bolt:0, repair:0, parts:0, buffs:0, lost:0}));
  let lastReceipt = -1;
  let kills = 0, wave = 0, first = 0;
  const triggered = new Set<Good>();
  const income = () => s.duo!.team.stats.reduce((sum, t)=>sum+t.income,0);
  for (let i = 0; i < 900 && s.status === "playing"; i++) {
    if (style !== "idle" && i % 7 === 0) {
      play(s,style,0,trips);
      play(s,style,1,trips);
    }
    const m = run.mix!, ammo = m.ammo;
    const e = s.duo!.night!.explore!, outside = e.out[1];
    const stage = stages[Math.min(2, Math.floor((run.last?.wave ?? 0)/3))];
    if (outside) stage.away++;
    tick(s, i * 1000 + 7000);
    const receipt = run.expedition!.receipts[1];
    if (receipt && receipt.at !== lastReceipt) {
      lastReceipt = receipt.at;
      stage.deliveries++;
      stage.gold += receipt.gold;
      stage.bolt += receipt.bolt;
      stage.repair += receipt.fixed;
      stage.parts += receipt.parts;
      if (receipt.tactics) stage.buffs++;
    } else if (outside && !e.out[1]) stage.lost++;
    if (occupied(s.dorms[0],s.duo!.night) > duoFloor(s.duo).length) throw Error("格位溢出");
    if (m.counter) triggered.add("spring");
    if (m.sparks) triggered.add("dynamo");
    if (m.ward) triggered.add("lantern");
    if (m.rewinds) triggered.add("watch");
    if (m.frostUntil) triggered.add("rime");
    if (m.ammo < ammo) triggered.add("magazine");
    if (run.last && wave !== run.last.wave) {
      wave = run.last.wave;
      if (run.last.defeated) kills++;
      if (wave===1) first=income();
    }
  }
  return { s, kills, first, triggered, small, stages, gold: income(), evolved:evolved(run,s.dorms[0]), win:s.endReason==="dawn"||s.endReason==="boss-defeated" };
}
