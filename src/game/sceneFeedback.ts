import { evolved } from "./run";
import { combatEvents, receivedEvents } from "./wire";
import { buildingStats } from "./catalog";
import { duoFloor, DUO_LAYOUT, roomPlan } from "./duo";
import type { DuoState, Building, GhostState, PublicMatchState } from "./types";
import { box, coin, cream, gold, ink, panel, star } from "./defenseArt";
import { paintChest } from "./nightArt";
import type { SceneSound } from "./sceneSound";

type Pen = CanvasRenderingContext2D;
type Point = { x: number; y: number };
type Effect = Point & {
  start: number;
  duration: number;
  kind: "drop" | "coin" | "shot" | "laser" | "frost" | "burst" | "chips" | "love" | "combo" | "text" | "cast" | "prize";
  color: string;
  target?: Point;
  text?: string;
};

export const route = { brute: "#ff7955", frost: "#83ecff", shade: "#e895ff", corrosive: "#bdf956" };
const pads = DUO_LAYOUT.slots.map(cell => ({
  cell, x: 320 + (cell.x - 32) * 48 + Math.sign(cell.x - 32) * 6, y: 190 + (cell.y - 16) * 48,
}));

const projections = new Map<string, typeof pads>();
export function padsFor(duo?: DuoState) {
  const room = duo?.night?.room;
  if (!room) return pads;
  const key = String(roomPlan(duo!.night!).width);
  let result = projections.get(key);
  if (!result) {
    result = duoFloor(duo).map(cell => ({
      cell, x: 320 + (cell.x - 32) * 42 + Math.sign(cell.x - 32) * 2, y: 187 + (cell.y - 16) * 44,
    }));
    projections.set(key, result);
  }
  return result;
}

// 展示用的纵向投影，门外压缩九格。
const gate = DUO_LAYOUT.entry.y;
export function laneY(y: number) {
  return y <= gate ? 51 + (y - 5) * 42 / (gate - 5) : 93 + (y - gate) * 23;
}

export function label(c: Pen, x: number, y: number, text: string, color = cream, size = 12) {
  c.font = 'bold ' + size + 'px "Microsoft YaHei", sans-serif';
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.lineWidth = 3;
  c.lineJoin = "round";
  c.strokeStyle = ink;
  c.fillStyle = color;
  c.strokeText(text, Math.round(x), Math.round(y));
  c.fillText(text, Math.round(x), Math.round(y));
}

function line(c: Pen, from: Point, to: Point, color: string, width: number) {
  c.beginPath();
  c.moveTo(from.x, from.y);
  c.lineTo(to.x, to.y);
  c.lineWidth = width;
  c.strokeStyle = color;
  c.stroke();
}

export function targetInRange(b: Building, ghosts: GhostState[], duo?: DuoState) {
  const r = buildingStats(b.kind, b.level).range;
  if (!r || (b.frozen && !(b.kind === "laser" && b.level >= 3))) return [];
  const distance = (g: GhostState) => Math.hypot(g.x - b.x, g.y - b.y);
  const near = ghosts.filter(g => g.hp > 0 && g.mode === "attack" && ((b.kind !== "frost" && duo?.night?.mods.includes("chase")) || distance(g) <= r));
  return b.kind === "laser" ? near.sort((a, b) => distance(a) - distance(b)).slice(0, 1) : near;
}

export type Actor = Point & {
  fromY: number; toY: number; moved: number; strike: number; hit: number; duration: number;
};
export type Gun = { angle: number; fired: number; repeat: boolean };

export class Feedback {
  readonly actors = new Map<string, Actor>();
  readonly guns = new Map<string, Gun>();
  private effects: Effect[] = [];
  private spare: Effect[] = [];
  doorHit = -Infinity;
  scaredUntil = 0;
  mobile = false;
  low = false;

  private get limit() { return this.low ? 16 : this.mobile ? 32 : 64; }

  constructor(readonly sound: SceneSound) {}

  private add(kind: Effect["kind"], x: number, y: number, start: number, duration: number,
    color: string, target?: Point, text?: string) {
    if (this.sound.reduced && !["love", "combo", "cast", "prize"].includes(kind)) return;
    if (this.effects.length >= this.limit) {
      if (kind === "shot" || kind === "burst") return;
      const i = this.effects.findIndex(e => e.kind !== "love" && e.kind !== "combo" && e.kind !== "cast");
      if (i < 0) return;
      this.spare.push(this.effects.splice(i, 1)[0]);
    }
    const item = this.spare.pop() ?? {} as Effect;
    item.kind = kind;
    item.x = x;
    item.y = y;
    item.start = start;
    item.duration = duration;
    item.color = color;
    item.target = target;
    item.text = text;
    this.effects.push(item);
  }

  private volley(prev: PublicMatchState, now: number, outage: boolean) {
    // 服务器在移动前齐射。用上一拍的位置和冻结计数，避免漏掉这一拍被击退的鬼。
    for (const b of prev.dorms[0].buildings) {
      const gun = this.guns.get(b.id);
      const pad = padsFor(prev.duo).find(p => p.cell.x === b.x && p.cell.y === b.y);
      if (!pad || !gun || (b.kind !== "frost" && outage)) continue;
      const targets = targetInRange(b, prev.ghosts, prev.duo);
      if (!targets.length) continue;
      const frost = b.kind === "frost";
      const laser = b.kind === "laser";
      const kind = frost ? "frost" : laser ? "laser" : "shot";
      const color = frost ? "#7feaff" : laser ? "#ff5688" : "#ffb135";
      gun.fired = now;
      gun.repeat = !frost && (prev.duo!.team.rapidUntil > prev.elapsed ||
        !!prev.duo!.night?.mods.includes("speed") && (prev.elapsed + 1) % 3 === 0);
      if (kind !== "frost") this.sound.play(kind, b.level);
      for (const [i, target] of targets.entries()) {
        const a = this.actors.get(target.id);
        if (!a) continue;
        const angle = Math.atan2(a.y - pad.y, a.x - pad.x);
        if (!i) gun.angle = angle + Math.PI / 2;
        const x = pad.x + 18 * Math.cos(angle);
        const y = pad.y + 18 * Math.sin(angle);
        for (let n = 0; n <= Number(gun.repeat); n++) {
          this.add(kind, x, y, now + n * 180, laser ? 230 : 320, color, a);
        }
      }
    }
  }

  sync(prev: PublicMatchState | undefined, s: PublicMatchState, now: number) {
    const d = s.dorms[0];
    const team = s.duo!.team;
    // 首帧、换局、回到前台后的大跨步均直接对齐权威状态，不补播过期演出。
    if (!prev || s.roomId !== prev.roomId || s.elapsed < prev.elapsed ||
      s.elapsed > prev.elapsed + 1 || prev.status === "ended" || document.hidden) {
      prev = undefined;
      this.effects.length = 0;
      this.actors.clear();
      this.guns.clear();
      this.doorHit = -Infinity;
      this.scaredUntil = 0;
    }
    const tick = prev && prev.elapsed < s.elapsed && s.wave === prev.wave;
    if (tick && prev) this.volley(prev, now, s.duo?.night?.coop?.event?.kind === "outage");
    if (prev) {
      const before = prev.dorms[0];
      const prior = prev.duo!.team;
      const night = s.duo!.night;
      const last = prev.duo!.night;
      if (night && last) {
        if (night.helper && night.helper.at !== last.helper?.at) {
          const target = night.helper.target ? this.actors.get(night.helper.target) : { x: 320, y: 139 };
          if (target) this.add("shot", 205, 90, now, 440, "#80ffbd", target);
        }
        if (night.readyAt > last.readyAt) this.sound.play("mirror");
        if (night.mirror > 1 && last.mirror === 1) this.sound.play("reward");
        if (tick && night.treeUntil >= s.elapsed) {
          for (const g of prev.ghosts) {
            const actor = this.actors.get(g.id);
            if (!actor || g.mode !== "attack") continue;
            this.add(night.mirror === 3 ? "laser" : "shot", 388, 64, now, 400, gold, actor);
            this.add("shot", 252, 81, now, 490, "#ff8ec8", actor);
          }
        }
        for (const [i, seat] of night.seats.entries()) {
          if (seat.pickups > last.seats[i].pickups) this.sound.play("pickup");
          if (seat.boxes > last.seats[i].boxes) {
            const y = 177 + i * 40;
            const old = this.effects.findIndex(e => e.kind === "prize" && e.y === y);
            if (old >= 0) this.spare.push(this.effects.splice(old, 1)[0]);
            this.add("prize", 320, y, now, 2200, gold, undefined, seat.prize);
            this.sound.play("reward");
          }
        }
      }
      const run = s.duo!.run, oldRun = prev.duo!.run;
      if (run && oldRun) {
        const mix = run.mix, beforeMix = oldRun.mix;
        if (mix && beforeMix) {
          if (mix.counter && mix.counter.at !== beforeMix.counter?.at)
            this.add("text", 377, 153, now, 850, "#ffdb9b", undefined, "回震 " + mix.counter.damage);
          if (mix.ward > beforeMix.ward)
            this.add("text", 320, 148, now, 1200, "#98f4e7", undefined, "门盾 +" + mix.ward);
          if (mix.rewinds > beforeMix.rewinds)
            this.add("text", 320, 202, now, 900, "#95ddff", undefined, "融雪 · 技能冷却缩短");
          if (mix.sparks > beforeMix.sparks)
            this.add("text", 411, 192, now, 800, gold, undefined, "引雷 +4电");
        }
        if (run.pulse && run.pulse.at !== oldRun.pulse?.at) {
          this.add("burst", 320, 84, now, 600, gold);
          this.add("text", 356, 116, now, 850, gold, undefined, "金潮 " + run.pulse.damage);
        }
        if (run.reflected && run.reflected.at !== oldRun.reflected?.at)
          this.add("text", 278, 124, now, 800, "#ffa5d0", undefined, "反伤 " + run.reflected.damage);
        if (evolved(run, d) && !evolved(oldRun, before)) {
          this.add("prize", 320, 211, now, 2100, gold, undefined, "黄金矿脉进化 · 金潮觉醒");
          this.sound.play("reward");
        }
        if (run.crit && run.crit.at !== oldRun.crit?.at) {
          const a = this.actors.get(run.crit.id);
          this.add("text", (a?.x ?? 320) - 35, (a?.y ?? 85) + 12, now + 80, 920, "#ffae62", undefined, "暴击 " + run.crit.damage);
        }
        if (run.loot && run.loot.at !== oldRun.loot?.at) {
          const a = this.actors.get(run.loot.id);
          this.add("drop", a?.x ?? 320, a?.y ?? 72, now, 860, gold, undefined,
            run.loot.chest ? "+1 组件" : "+" + run.loot.gold + "金");
        }
        if (run.last?.defeated && run.last.wave !== oldRun.last?.wave) {
          this.add("drop", 320, 94, now, 1050, gold, undefined, "首领 +" + (run.last.bounty + run.last.speed));
          this.sound.play("reward");
        }
      }
      const events = receivedEvents.get(s) ?? combatEvents(prev, s);
      if (events.includes("combo")) {
        this.add("combo", 320, 95, now, 1000, "#fff4a9");
        this.sound.play("combo");
      }
      if (events.includes("revive")) {
        this.add("love", 320, 274, now, 1200, "#8fffd7", undefined, "救援成功");
        this.sound.play("revive");
      }
      if (before.bedLevel < d.bedLevel) {
        this.add("love", 320, 273, now, 1250, "#ffacc0", undefined, "好梦 Lv." + d.bedLevel);
        this.sound.play("build", d.bedLevel);
      }
      if (before.doorLevel < d.doorLevel) {
        this.add("burst", 320, 135, now, 550, gold);
        if (run) this.add("text", 320, 140, now, 1280, gold, undefined, "铁门 Lv." + d.doorLevel + "  +" + (d.doorMaxHp - before.doorMaxHp));
        this.sound.play("build", d.doorLevel);
      }
      if (events.includes("door") || events.includes("bed")) {
        const door = events.includes("door");
        if (door) this.doorHit = now;
        this.scaredUntil = now + (d.doorHp ? 380 : 740);
        this.add("chips", 320, door ? 137 : 274, now, 510, door ? "#ffba62" : "#ff947f");
        this.sound.play("door");
      }
      for (const seat of [0, 1] as const) {
        const earned = team.stats[seat].income - prior.stats[seat].income;
        if (earned > 0) {
          if (run && run.rich[seat] !== oldRun?.rich[seat]) {
            this.add("text", seat ? 390 : 250, 237, now, 950, gold, undefined, "暴富 ×2");
          }
          this.add("coin", (night?.seats[seat].side ?? seat) ? 390 : 250, 279, now, 750, gold, undefined, "+" + earned);
          this.sound.play("coin");
        }
      }
    }
    for (const id of this.guns.keys()) if (!d.buildings.some(b => b.id === id)) this.guns.delete(id);
    for (const b of d.buildings) {
      const pad = padsFor(s.duo).find(p => p.cell.x === b.x && p.cell.y === b.y);
      if (!pad) continue;
      const gun = this.guns.get(b.id) ?? { angle: 0, fired: -Infinity, repeat: false };
      this.guns.set(b.id, gun);
      if (prev && (prev.dorms[0].buildings.find(old => old.id === b.id)?.level ?? 0) < b.level) {
        this.add("burst", pad.x, pad.y, now, 490, cream);
        this.sound.play("build", b.level);
      }
      const aim = targetInRange(b, s.ghosts, s.duo)[0];
      if (now - gun.fired > 400) gun.angle = Math.atan2(320 - pad.x, pad.y - laneY(aim?.y ?? gate));
    }
    for (const [id, a] of this.actors) {
      if (s.ghosts.some(g => g.id === id && g.hp > 0)) continue;
      if (prev && s.wave === prev.wave) this.add("burst", a.x, a.y, now + 100, 490, "#fecbff");
      this.actors.delete(id);
    }
    let side = 0;
    const boss = s.ghosts.some(g => !g.summonKind);
    for (const g of s.ghosts) {
      if (g.hp <= 0) continue;
      const old = prev?.ghosts.find(p => p.id === g.id && p.level === g.level);
      const y = laneY(g.y);
      const a = (old && this.actors.get(g.id)) || {
        x: 320, y, fromY: y, toY: y, moved: now, strike: -Infinity, hit: -Infinity, duration: 1,
      };
      // 同格召唤物只在画面上分列，进门后挤向中间过道，避免完全盖住前排塔。
      const column = g.summonKind && (boss || s.duo?.run && s.ghosts.length > 1) ? side++ : -1;
      const spread = Math.min(1, Math.max(0, (g.y - gate) / 2));
      const gap = 42 + Math.floor(column / 2) % 3 * 29;
      a.x = column === -1 ? 320 : 320 + (column % 2 ? 1 : -1) * Math.round(gap * (1 - spread * 0.44));
      this.actors.set(g.id, a);
      if (!old) {
        if (prev) {
          this.add("burst", a.x, y, now, 430, route[g.path]);
          this.sound.play("ghost");
        }
        continue;
      }
      const cast = old.chargeLeft === 1 && !g.chargeLeft && g.mode === "attack" && g.rage === 0;
      if (y !== a.toY) {
        a.fromY = a.y;
        a.toY = y;
        a.moved = now;
        a.duration = cast ? 180 : g.mode === "retreat" ? 560 : 850;
      }
      if (g.hp < old.hp) {
        a.hit = now + (tick ? 105 : 0);
        this.add("text", a.x + 17, a.y - 4, a.hit, 630, cream, undefined, "-" + Math.round(old.hp - g.hp));
      }
      if (g.chargeLeft && !old.chargeLeft) this.sound.play("charge");
      if (cast) {
        this.add("cast", a.x, a.y, now, 640, route[g.path], { x: 320, y: 137 });
        this.sound.play("cast");
      }
      if (cast || (tick && s.duo?.night?.coop?.event?.kind !== "freeze" && !g.chargeLeft && g.mode === "attack" && old.y === g.y &&
        (g.y === gate || g.y === DUO_LAYOUT.bed[0].y))) a.strike = now;
      if (g.mode === "retreat" && g.mode !== old.mode) this.sound.play("ghost");
    }
  }

  draw(c: Pen, now: number, halfWidth: number, centerX = 320) {
    while (this.effects.length > this.limit) this.spare.push(this.effects.shift()!);
    const reduced = this.sound.reduced;
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      const t = (now - e.start) / e.duration;
      if (t >= 1) {
        this.spare.push(e);
        this.effects.splice(i, 1);
        continue;
      }
      if (t < 0) continue;
      const { x, y, color, target, kind } = e;
      // Beams can cross the crop even if both ends are off screen.
      const radius = kind === "combo" ? 112 : 80;
      const tx = target?.x ?? x, ty = target?.y ?? y;
      if (Math.max(x, tx) < centerX - halfWidth - radius || Math.min(x, tx) > centerX + halfWidth + radius ||
          Math.max(y, ty) < -radius || Math.min(y, ty) > 360 + radius) continue;
      if (reduced) {
        if (kind === "combo" || kind === "love") label(c, x, y - 22, e.text ?? "双人合击", color);
        if (kind === "prize") label(c, x, y, e.text!, gold);
        if (kind === "cast") label(c, x, y - 28, "强攻", color);
        continue;
      }
      c.save();
      c.globalAlpha = Math.min(1, (1 - t) * 3);
      if (kind === "prize") {
        const top = Math.round(y - Math.sin(Math.min(1, t * 4) * Math.PI) * 9);
        panel(c, x - 128, top - 17, 256, 34, ink, 5);
        c.translate(x - 125, top - 15);
        paintChest(c);
        const title = e.text!;
        const split = title.indexOf(" + ");
        if (split > 0 && title.length > 18) {
          label(c, 141, 8, title.slice(0, split), gold, 11);
          label(c, 141, 22, title.slice(split+3).replaceAll("号位", ""), cream, 11);
        } else label(c, 141, 15, title, gold, 12);
        for (let j = 0; j < 7; j++) {
          const angle = j * Math.PI * 2 / 7;
          star(c, 18 + 32 * Math.cos(angle + t), 15 + 21 * Math.sin(angle + t), 2, cream);
        }
      } else if (kind === "drop") {
        const u = t * t;
        const end = centerX - halfWidth * .72;
        const px = x + (end - x) * u, py = y * (1-u) + 12*u + Math.sin(t*Math.PI)*26;
        coin(c, px, py);
        star(c, px + 10, py - 6, 3, cream);
        label(c, x, y + 28 - t * 18, e.text!, gold, 13);
      } else if (kind === "coin") {
        const top = y - Math.sin(t * Math.PI * 0.81) * 21;
        coin(c, x - 8, top);
        label(c, x + 11, top, e.text!, gold, 11);
      } else if (kind === "text") {
        label(c, x + 16 * t, Math.max(9, y - 18 * t), e.text!, color);
      } else if (kind === "combo") {
        const u = Math.min(1, t * 3);
        for (const side of [-1, 1]) {
          const beam = side > 0 ? "#66ffdf" : "#ff799f";
          const end = { x: x + side * (1 - u) * 42, y: 286 - u * 226 };
          line(c, { x: x + 18 * side, y: 292 }, end, beam + "66", 11);
          line(c, { x: x + 18 * side, y: 292 }, end, beam, 4);
          star(c, end.x, end.y, 7, cream);
        }
        if (u === 1) {
          for (let j = 0; j < 16; j++) {
            const rad = (t - 0.33) * 155;
            star(c, x + Math.cos(j * Math.PI / 8) * rad, 68 + Math.sin(j * Math.PI / 8) * rad * 0.6, 4, j % 2 ? cream : gold);
          }
          label(c, x, 42, "双人合击", color, 18);
        }
      } else if (kind === "love") {
        for (let j = 0; j < 8; j++) {
          const cx = x + (j - 3.5) * 15;
          const cy = y + 44 - t * 74 + 7 * (j % 3);
          box(c, cx - 4, cy, 3, 4, color);
          box(c, cx + 1, cy, 3, 4, color);
          box(c, cx - 2, cy + 2, 4, 4, color);
          star(c, cx + 6, cy + 6, 2, cream);
        }
        label(c, x, y - 2 - t * 13, e.text!, color);
      } else if (target) {
        if (kind === "laser" || kind === "cast") {
          line(c, e, target, color + "77", kind === "cast" ? 16 : 9);
          line(c, e, target, color, 5);
          line(c, e, target, cream, 2);
        } else {
          const at = (v: number) => ({ x: x + v * (target.x - x), y: y + v * (target.y - y) });
          const p = Math.min(1, t * 1.8);
          line(c, at(Math.max(0, p - 0.26)), at(p), color, 4);
          star(c, at(p).x, at(p).y, 3, cream);
        }
        if (t < 0.5) star(c, x, y, 5, color);
        else for (let k = 0; k < 5; k++) {
          star(c, target.x + t * 16 * Math.sin(k * 1.26), target.y + t * 16 * Math.cos(k * 1.26), 2, k % 2 ? color : cream);
        }
      } else {
        for (let j = 0; j < 10; j += this.low ? 2 : 1) {
          const px = x + Math.cos(j * 0.63) * (6 + t * 33);
          const py = y + Math.sin(j * 0.63) * t * 28;
          if (kind === "chips") panel(c, px, py + 44 * t * t, 5, 4, j % 2 ? color : "#894027", 1);
          else star(c, px, py, j % 2 ? 2 : 4, color);
        }
      }
      c.restore();
    }
  }
}
