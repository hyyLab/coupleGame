import { describe, expect, it } from "vitest";
import { room } from "./run-sim";
import { closeLedger } from "../worker/game/run";
import { sortie, firstStop, routeOptions } from "../src/game/sortie";
import { ARMOR, SALVO, campus, legacy } from "../src/game/explore";
const { FINDS, HOME, LOCKERS, cell, walkable, MAP, COLS, adjacent } = legacy;
import type { ClientAction, MatchState } from "../src/game/types";
import { applyAction, autoAssignDorm, createMatch, normalizeMatchState, releaseSeats, syncMovement, tick } from "../worker/game";
import { fightDuo, spawnDuoWave } from "../worker/game/duo-combat";

function start(p9 = true, p10 = false) {
  const s = createMatch("AB12", "duo");
  s.players = ["a", "b"].map(id => ({ id, name: id, ready: true, alive: true, connected: true }));
  applyAction(s, "a", { type: "start", night: true, blind: true, p9, p9b: p10, p10 });
  applyAction(s, "a", { type: "check-in", room: "nook" });
  for (let t = 200; s.pickLeft && t < 5000; t += 200) syncMovement(s, t);
  expect(s.pickLeft).toBe(0);
  return s;
}
const map = (s: MatchState) => s.duo!.night!.explore!;
const act = (s: MatchState, a: ClientAction, id = "a") => applyAction(s, id, a, s.exploreClock?.at ?? 0);
const leave = (s: MatchState, id = "a") => act(s, { type: "leave-bed" }, id);
const go = (s: MatchState, to: number, id = "a") => act(s, { type: "explore-move", cell: to }, id);
function walk(s: MatchState, n: number) {
  for (let i = 0; i < n && s.exploreClock; i++) syncMovement(s, s.exploreClock.at + 200);
}
function caught() {
  const s = start();
  leave(s);
  go(s, FINDS[2].at);
  walk(s, 8);
  expect(map(s).chase).toBe(0);
  walk(s, 15);
  expect(map(s).out[0]).toMatchObject({ bag: [2], downUntil: 24 });
  return s;
}

describe("P9-A 探索与逃生", () => {
  it("P8 存档不自动升级，拒绝探索和越权结算", () => {
    const s = normalizeMatchState(structuredClone(start(false)))!;
    expect(map(s)).toBeUndefined();
    expect(() => leave(s)).toThrow(/未开启/);
    expect(() => go(s, HOME)).toThrow(/未开启/);
  });

  it("所有可走格均能不穿墙到达，拒绝假格子、跳跃及额外计时", () => {
    const s = start();
    leave(s);
    map(s).stunnedUntil = 99;
    for (const bad of [-1, COLS * MAP.length, cell(4,0), 1.5, NaN, Infinity, "2" as unknown as number]) {
      expect(() => go(s, bad)).toThrow(/地板/);
    }
    go(s, FINDS[0].at);
    syncMovement(s, 199);
    expect(map(s).out[0]?.cell).toBe(HOME);
    syncMovement(s, 200);
    syncMovement(s, 200);
    expect(map(s).out[0]?.cell).toBe(legacy.TRANSFER);
    for (let dest = 0; dest < MAP.length * COLS; dest++) {
      if (dest === HOME || !walkable(dest)) continue;
      go(s, dest);
      const r = map(s).out[0]!;
      for (let i = 0; r.target !== undefined && i < 20; i++) {
        const from = r.cell;
        walk(s, 1);
        expect(adjacent(from, r.cell) && walkable(r.cell)).toBe(true);
      }
      expect(r.cell).toBe(dest);
    }
    expect(map(s).out[0]?.bag).toHaveLength(2);
  });

  it("个人停产与建造互斥，拾取不入账，重载后到家同拍结算且不能重复", () => {
    let s = start();
    leave(s);
    expect(() => leave(s)).toThrow();
    expect(() => act(s, { type: "night-box", expected: 0 })).toThrow();
    expect(() => act(s, { type: "upgrade-bed", expectedLevel: 1 })).toThrow();
    go(s, FINDS[3].at);
    tick(s, 1000);
    walk(s, 2);
    expect(s.players[0].coins).toBe(160);
    expect(s.players[1].coins).toBeGreaterThan(160);
    expect(s.dorms[0].lightning).toBe(0);
    expect(map(s).out[0]?.bag).toEqual([3]);
    s = normalizeMatchState(JSON.parse(JSON.stringify(s)))!;
    s.dorms[0].doorHp -= 130;
    go(s, HOME);
    walk(s, 6);
    expect(s.players[0]).toMatchObject({ coins:190, inBed:true, x:32.5, dormId:"duo" });
    expect(s.duo!.team.stats[0]).toMatchObject({ income:30, repair:120 });
    expect(s.dorms[0].lightning).toBe(5);
    expect(s.exploreClock).toBeUndefined();
    expect(() => go(s, HOME)).toThrow();
    leave(s);
    go(s, FINDS[3].at);
    walk(s, 6);
    expect(map(s).out[0]?.bag).toEqual([]);
  });

  it("同拍争抢按席位只进一个包，第三、五波各补一次", () => {
    const s = start();
    leave(s, "b"); leave(s);
    go(s, FINDS[3].at, "b"); go(s, FINDS[3].at);
    walk(s, 6);
    expect(map(s).out.map(r => r?.bag)).toEqual([[3], []]);
    for (const [wave, at] of [[2,90],[4,180],[6,270]]) {
      s.duo!.waveStartedAt = 8;
      s.wave = wave; s.elapsed = at - 1; map(s).taken = 15;
      tick(s, 1200);
      expect(map(s).taken).toBe(wave === 6 ? 15 : 0);
    }
  });

  it("追击不隔墙，指定柜子才能藏好，躲藏时丢失仇恨，点别格出柜", () => {
    const s = start();
    leave(s);
    go(s, cell(4, 3));
    walk(s, 4);
    expect(map(s).chase).toBe(0);
    go(s, LOCKERS[1]);
    walk(s, 1);
    expect(map(s).out[0]?.hidden).toBe(true);
    expect(map(s).chase).toBeUndefined();
    walk(s, 55);
    expect(s.players[0].alive).toBe(true);
    go(s, HOME);
    expect(map(s).out[0]?.hidden).toBeUndefined();
  });

  it("倒地不可自救、远程背人或套用破门救援。背人慢行，单次冲刺回家保留包和贡献", () => {
    const s = caught();
    s.dorms[0].doorHp = 0;
    expect(() => go(s, HOME)).toThrow();
    expect(() => act(s, { type: "revive" }, "b")).toThrow();
    leave(s, "b");
    const carry = () => act(s, { type:"carry" }, "b");
    const dash = () => act(s, { type:"sprint" }, "b");
    expect(carry).toThrow();
    expect(dash).toThrow();
    go(s, FINDS[2].at, "b");
    walk(s, 6);
    carry();
    expect(carry).toThrow();
    go(s, HOME, "b");
    walk(s, 3);
    expect(map(s).out.map(r => r?.cell)).toEqual([cell(1,5),cell(1,5)]);
    dash();
    expect(dash).toThrow();
    expect(() => go(s, 0, "b")).toThrow();
    walk(s, 5);
    expect(s.players.every(p => p.inBed && p.alive)).toBe(true);
    expect(s.players[0].coins).toBe(250);
    expect(s.duo!.team.stats[1].revives).toBe(1);
    expect(s.duo!.team.revives).toBe(2);
    expect(s.dorms[0].doorHp).toBe(0);
  });

  it("离席补位保留倒地与包，超时后无物资回床，双倒地不会卡局", () => {
    const s = caught();
    releaseSeats(s, new Set(["a"]), "leave");
    const p = { id:"c", name:"c", ready:true, alive:true, connected:true };
    s.players.push(p);
    autoAssignDorm(s, p);
    expect(p).toMatchObject({ alive:false, inBed:false, duoSeat:0 });
    leave(s,"b");
    s.elapsed = 8;
    go(s, FINDS[2].at, "b");
    walk(s, 10);
    expect(s.players.every(p => !p.alive)).toBe(true);
    s.elapsed = 32;
    walk(s, 1);
    expect(s.players.every(p => p.inBed && p.alive && p.coins === 160)).toBe(true);
  });

  it("第七波强化发现距离，躲柜时不能隔空拿东西，改道经过物资格不领", () => {
    const s = start();
    leave(s);
    go(s, cell(5,3));
    walk(s,3);
    expect(map(s).chase).toBeUndefined();
    s.wave = 7;
    walk(s,1);
    expect(map(s).chase).toBe(0);
    go(s, LOCKERS[3]);
    walk(s,1);
    expect(map(s).out[0]?.hidden).toBe(true);
    map(s).stunnedUntil = 99;
    go(s, cell(0,6));
    walk(s,10);
    expect(map(s).out[0]).toMatchObject({ cell:cell(0,6), bag:[] });
    expect(map(s).taken).toBe(0);
  });

  it("背人途中再次倒地，两人都能超时回家，不能提前发奖或增加救援次数", () => {
    const s = caught();
    leave(s,"b");
    go(s, FINDS[2].at,"b");
    walk(s,6);
    act(s,{ type:"carry" },"b");
    s.elapsed = 7;
    walk(s,1);
    expect(s.players.every(p => !p.alive)).toBe(true);
    expect(map(s).out[1]?.carry).toBeUndefined();
    s.elapsed = 32;
    walk(s,1);
    expect(s.players.every(p => p.inBed && p.coins === 160)).toBe(true);
    expect(s.duo!.team.stats[1].revives).toBe(0);
  });

  it("天亮清包，无尽保留已取记录，床毁优先且重开无残留", () => {
    const s = start();
    leave(s);
    go(s, FINDS[3].at);
    walk(s,6);
    s.elapsed = 419;
    s.wave = 8;
    s.duo!.waveStartedAt = 315;
    tick(s,1400);
    expect(s.endReason).toBe("dawn");
    expect(s.players[0]).toMatchObject({ coins:160, inBed:true });
    expect(map(s).out).toEqual([null,null]);
    act(s, { type:"endless" });
    expect(map(s).taken).toBe(8);
    leave(s);
    s.dorms[0].bedHp = 0;
    tick(s,1600);
    expect(s.endReason).toBe("bed-destroyed");
    expect(s.players.every(p => !p.alive && !p.inBed)).toBe(true);
    act(s,{ type:"restart" });
    expect(s.duo?.night).toBeUndefined();
    expect(s.exploreClock).toBeUndefined();
  });

  it("背人者掉线停在原地，24 秒到期乘客仍能脱困，不能延长保包时间", () => {
    const s = caught();
    leave(s,"b");
    go(s, FINDS[2].at,"b");
    walk(s,6);
    act(s,{ type:"carry" },"b");
    s.players[1].connected = false;
    map(s).stunnedUntil = 99;
    s.elapsed = 24;
    walk(s,1);
    expect(map(s).out[0]).toBeNull();
    expect(map(s).out[1]?.carry).toBeUndefined();
    expect(s.players[0]).toMatchObject({ alive:true, inBed:true, coins:160 });
    expect(s.duo!.team.stats[1].revives).toBe(0);
  });

  it("出入与全员外出易损，技能仍能护门，破门后只击倒床上玩家", () => {
    const s = start();
    leave(s);
    spawnDuoWave(s, "brute");
    const g = s.ghosts[0], d = s.dorms[0];
    g.y = 21;
    s.elapsed = 1;
    const hit = () => { const before = d.doorHp; fightDuo(s); return before - d.doorHp; };
    expect(hit()).toBe(15);
    s.elapsed = 5;
    expect(hit()).toBe(10);
    leave(s, "b");
    s.elapsed = 9;
    expect(hit()).toBe(15);
    act(s, { type:"skill", skill:"guard" });
    expect(hit()).toBe(0);
    go(s, HOME, "b");
    walk(s, 1);
    d.doorHp = 0;
    g.killCd = 1;
    fightDuo(s);
    expect(s.players.map(p => p.alive)).toEqual([true,false]);
  });
});

describe("P10 · 扩大地图与组件", () => {
  it("首次推荐医务室，被取后改道，个人上交后不再引导", () => {
    const e = map(start(true,true));
    expect(firstStop(e,0)).toBe(3);
    e.taken = 8;
    expect(firstStop(e,0)).toBe(2);
    e.p10!.delivered = 1;
    expect(firstStop(e,0)).toBeUndefined();
    expect(firstStop(e,1)).toBe(2);
    e.taken = 15;
    expect(firstStop(e,1)).toBeUndefined();
  });
  it("门外压力、蓄力、时停、危门、搭档和临近换波决定建议，不阻止下床", () => {
    const s = Object.assign(start(true,true), {countdown:0,matched:false});
    const advice = () => sortie(s,0);
    expect(advice().safe).toBe(true);
    s.interLeft = 5;
    expect(advice().safe).toBe(false);
    s.interLeft = 0;
    s.elapsed = 10;
    spawnDuoWave(s,"brute");
    const g = s.ghosts[0];
    expect(advice().safe).toBe(true);
    g.y = 12;
    expect(advice().text).toContain("逼近");
    g.y = 14;
    expect(advice().text).toContain("撞门");
    g.chargeLeft = 3;
    expect(advice().text).toContain("蓄力");
    const c = s.duo!.night!.coop!;
    c.event = {kind:"freeze",at:10,until:20,taken:0};
    expect(advice().safe).toBe(true);
    s.dorms[0].doorHp = 100;
    expect(advice().safe).toBe(false);
    leave(s);
    expect(advice().text).toContain("回家");
    s.dorms[0].doorHp = s.dorms[0].doorMaxHp;
    delete c.event;
    expect(sortie(s,1).text).toContain("搭档在外");
    map(s).chase = 0;
    expect(advice().text).toContain("躲柜");
  });
  it("全图四邻格连通，每个交互点合法且不与常驻地标冲突，查寝前能从最远处跑回", () => {
    const m = campus;
    expect([m.COLS,m.MAP.length]).toEqual([15,9]);
    const landmarks = [m.HOME,m.CHEST,m.HIDDEN,m.TRANSFER,...m.PLATES,...m.LOCKERS,...m.FINDS.map(f=>f.at)];
    expect(new Set(landmarks).size).toBe(landmarks.length);
    for (const i of Object.values(m.SITES).flat()) expect(landmarks).not.toContain(i);
    for (const i of [...landmarks,...Object.values(m.SITES).flat(),m.warden,m.patrolStart,m.patrolEnd]) {
      expect(m.walkable(i)).toBe(true);
    }
    const dist = m.routes(m.HOME);
    for (let i=0; i<dist.length; i++) {
      if (!m.walkable(i)) continue;
      expect(dist[i]).toBeGreaterThanOrEqual(0);
      expect(dist[i]).toBeLessThan(30);
      const next = m.nextCell(i,m.HOME);
      expect(m.adjacent(i,next) && m.walkable(next)).toBe(true);
      if (i !== m.HOME) expect(dist[next]).toBe(dist[i]-1);
    }
  });
  it("组件随普通物资入包、重连保留、回家入库，抢同一格不会重复", () => {
    const m = campus;
    let s = start(true,true);
    leave(s); leave(s,"b");
    map(s).stunnedUntil = 99;
    for (const bad of [-1, m.COLS*m.MAP.length, m.cell(6,0), 1.5]) expect(() => go(s,bad)).toThrow(/地板/);
    for (const i of [3,1]) {
      for (const id of ["a","b"]) go(s,m.FINDS[i].at,id);
      walk(s,20);
    }
    expect(map(s).out.map(r=>r?.bag)).toEqual([[3,1],[]]);
    expect(map(s).p10!.parts).toBe(0);
    s = normalizeMatchState(JSON.parse(JSON.stringify(s)))!;
    go(s,m.HOME); walk(s,20);
    expect(map(s).p10).toMatchObject({parts:3,delivered:1});
    expect(s.players[0].coins).toBe(250);
    expect(s.dorms[0].lightning).toBe(25);
    expect(() => go(s,m.HOME)).toThrow();
  });
  it.each([true,false])("背回结算组件，超时清包 %s", rescue => {
    const s = start(true,true), m = campus;
    leave(s);
    go(s,m.FINDS[2].at);
    walk(s,25);
    expect(map(s).out[0]).toMatchObject({bag:[2],downUntil:24});
    if (rescue) {
      leave(s,"b"); go(s,m.FINDS[2].at,"b"); walk(s,8);
      act(s,{type:"carry"},"b"); act(s,{type:"sprint"},"b"); walk(s,20);
    } else {
      s.elapsed = 24;
      walk(s,1);
    }
    expect(map(s).out).toEqual([null,null]);
    expect(map(s).p10!.parts).toBe(Number(rescue));
  });
});

describe("实物局 · 路线预览、往返与交货",()=>{
  const trip=(s:MatchState,site:number,id="a")=>act(s,{type:"leave-bed",site},id);
  it("预览按实际走距和职业估时，非法目标拒绝离床，改道取消自动返程",()=>{
    const s=room(7,false,true,true);
    const routes=()=>routeOptions({...s,countdown:0,matched:false},0);
    const normal=routes();
    expect(normal[0].seconds).toBeGreaterThan(normal[3].seconds);
    expect(normal[1]).toMatchObject({bolt:20,parts:2,tactics:ARMOR,wave:1,late:false});
    s.duo!.night!.coop!.jobs[0]="scout";
    expect(routes()[1].seconds).toBeLessThan(normal[1].seconds);
    s.interLeft=2;
    expect(routes()[0]).toMatchObject({wave:2,late:true});
    const before=structuredClone(s);
    for(const i of [-1,4,1.2,NaN]) expect(()=>trip(s,i)).toThrow("路线");
    expect(s).toEqual(before);
    trip(s,0);
    go(s,campus.LOCKERS[3]);
    walk(s,6);
    expect(map(s).out[0]).toMatchObject({hidden:true,bag:[]});
    expect(map(s).out[0]?.returnTrip).toBeUndefined();
    go(s,campus.FINDS[3].at);
    walk(s,7);
    expect(map(s).out[0]?.target).toBeUndefined();
    expect(()=>trip(room(1),1)).toThrow("路线");
  });
  it.each([0,1,2,3])("地点 %i 拿到后不提前入账，重连自动返程只发一次",site=>{
    let s=room(7,false,true,true);
    map(s).stunnedUntil=10;
    const d=s.dorms[0];
    d.doorHp-=60;
    const option=routeOptions({...s,countdown:0,matched:false},0)[site];
    trip(s,site);
    const steps=campus.routes(campus.HOME)[campus.FINDS[site].at];
    walk(s,steps);
    expect(map(s).out[0]).toMatchObject({bag:[site],target:campus.HOME});
    expect(s.duo!.run!.expedition).toEqual({queued:0,active:0,receipts:[null,null]});
    expect([s.players[0].coins,d.lightning,map(s).p10!.parts]).toEqual([160,0,0]);
    s=normalizeMatchState(JSON.parse(JSON.stringify(s)))!;
    walk(s,steps);
    const r=s.duo!.run!, exp=r.expedition!;
    expect(exp.receipts[0]).toMatchObject({gold:option.gold,parts:option.parts,bolt:option.bolt,
      fixed:site===3 ? 60 : 0,tactics:option.tactics,wave:1});
    expect([s.players[0].coins,s.dorms[0].lightning,r.crystals]).toEqual([160+option.gold,option.bolt,option.parts]);
    const home=structuredClone(s);
    expect(()=>trip(s,site,"b")).toThrow("路线");
    expect(s).toEqual(home);
    act(s,{type:"summon",wave:1});
    expect(exp).toMatchObject({queued:0,active:option.tactics});
    closeLedger(s,false);
    expect(exp.active).toBe(0);
  });
  it("双端同时出发只领一份，抢开后才回家则延至下一波",()=>{
    const s=room(7,false,true,true), exp=s.duo!.run!.expedition!;
    map(s).stunnedUntil=20;
    trip(s,0); trip(s,0,"b"); walk(s,30);
    expect(map(s).out).toEqual([null,null]);
    expect(exp.receipts.filter(Boolean)).toHaveLength(1);
    expect(exp.queued).toBe(SALVO);
    trip(s,1);
    act(s,{type:"summon",wave:1},"b");
    walk(s,30);
    expect(exp).toMatchObject({active:SALVO,queued:ARMOR});
    expect(exp.receipts[0]?.wave).toBe(2);
    closeLedger(s,true);
    act(s,{type:"summon",wave:2});
    expect(exp).toMatchObject({active:ARMOR,queued:0});
  });
  it("倒地撤销路线，丢包后没有奖励或回执",()=>{
    const s=room(7,false,true,true);
    trip(s,0);
    const e=map(s);
    e.patrol=campus.nextCell(campus.HOME,campus.FINDS[0].at);
    walk(s,1);
    expect(e.out[0]?.downUntil).toBe(24);
    expect(e.out[0]?.returnTrip).toBeUndefined();
    s.elapsed=24; walk(s,1);
    expect(s.duo!.run!.expedition).toEqual({active:0,queued:0,receipts:[null,null]});
    expect(e.out[0]).toBeNull();
  });

  it("炮伤和门床减伤作用于实战，未激活不生效",()=>{
    const battle=(mask:number,broken=false)=>{
      const s=room(7,false,true,true),d=s.dorms[0];
      act(s,{type:"build",kind:"turret",x:31,y:16});
      s.duo!.run!.expedition!.queued=mask;
      act(s,{type:"summon",wave:1});
      s.elapsed=5;
      if(broken) d.doorHp=0;
      const g=Object.assign(s.ghosts[0],{hp:10000,maxHp:10000,attack:100,y:broken ? 21 : 14});
      fightDuo(s);
      return {shot:10000-g.hp,door:d.doorMaxHp-d.doorHp,bed:d.bedMaxHp-d.bedHp};
    };
    const base=battle(0),buff=battle(SALVO|ARMOR);
    expect(buff.shot).toBeGreaterThan(base.shot);
    expect([base.door,buff.door]).toEqual([100,80]);
    // 单秒床伤先封顶 80，再结算路线减伤。
    expect([battle(0,true).bed,battle(ARMOR,true).bed]).toEqual([80,64]);
  });
});
