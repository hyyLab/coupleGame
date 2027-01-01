import { describe, expect, it } from "vitest";
import { INCIDENTS, type EventKind, type Job } from "../src/game/coop";
import { campus } from "../src/game/explore";
const { CHEST, HIDDEN, PLATES, SITES, TRANSFER, FINDS, HOME, LOCKERS, routes } = campus;
import type { ClientAction, MatchState } from "../src/game/types";
import { applyAction, createMatch, normalizeMatchState, releaseSeats, setSeed, syncMovement, tick } from "../worker/game";
import { tickEvents } from "../worker/game/duo-events";
import { fightDuo, spawnDuoWave } from "../worker/game/duo-combat";
import { produceDuo } from "../worker/game/duo-economy";

function hall(enabled = true) {
  const s = createMatch("AB12", "duo");
  setSeed(s, 3);
  s.players = ["a", "b"].map(id => ({id, name:id, ready:true, alive:true, connected:true}));
  applyAction(s, "a", { type:"start", night:true, blind:true, p9:true, p9b:enabled, p10:enabled });
  return s;
}
const action = (s: MatchState, a: ClientAction, who = 0, now = 0) => applyAction(s, who ? "b" : "a", a, now);
const coop = (s: MatchState) => s.duo!.night!.coop!;
const map = (s: MatchState) => s.duo!.night!.explore!;
function play(a: Job = "engineer", b: Job = "nurse") {
  const s = hall();
  action(s, { type:"job", job:a });
  action(s, { type:"job", job:b },1);
  action(s, { type:"check-in", room:"nook" });
  for (let t = 200; s.pickLeft && t < 5000; t += 200) syncMovement(s,t);
  expect(s.pickLeft).toBe(0);
  return s;
}
function event(s: MatchState, kind: EventKind) {
  const index = ["choice","pulse","code","relay"].indexOf(kind);
  coop(s).next = s.elapsed;
  coop(s).round = index < 0 ? 1 : index * 3;
  if (kind in INCIDENTS) s.eventSecret!.pool = [kind as keyof typeof INCIDENTS];
  tickEvents(s);
  expect(coop(s).event?.kind).toBe(kind);
  return coop(s).event!;
}
const respond = (s: MatchState, value: number, who = 0, now = 0) => {
  const ev = coop(s).event!;
  action(s, { type:"event", at:ev.at, value, step:ev.step }, who, now);
};
const leave = (s: MatchState, who = 0) => action(s, {type:"leave-bed"}, who);
const go = (s: MatchState, cell: number, who = 0) => action(s,{type:"explore-move",cell},who);
function walk(s: MatchState, count: number) {
  for (let i = 0; i < count && s.exploreClock; i++) syncMovement(s, s.exploreClock.at + 200);
}

describe("P9-B · 事件时钟和挑战", () => {
  it("旧局不补字段，越权选职无效，新局重开清理私有状态", () => {
    const old = normalizeMatchState(structuredClone(hall(false)))!;
    expect(coop(old)).toBeUndefined();
    expect(() => action(old, {type:"job", job:"merchant"})).toThrow();
    expect(() => action(hall(), {type:"job", job:"constructor" as Job})).toThrow();
    const s = play();
    expect(() => action(s,{type:"job", job:"guardian"})).toThrow();
    event(s,"choice");
    s.dorms[0].bedHp = 0;
    tick(s);
    expect(coop(s).event).toBeUndefined();
    action(s, {type:"restart"});
    expect(s.eventSecret).toBeUndefined();
    expect(s.duo!.night).toBeUndefined();
  });

  it("入住第 18 秒开始，每 36 秒一次，十种意外不放回抽取，超时不发奖", () => {
    const s = play(), incidents = new Set(), games = [];
    for (let i = 1; i <= 540; i++) {
      s.elapsed = i;
      tickEvents(s);
      const ev = coop(s).event;
      if (i < 18) expect(ev).toBeUndefined();
      if ((i - 18) % 36 === 0) {
        expect(ev?.at).toBe(i);
        if (ev!.kind in INCIDENTS) incidents.add(ev!.kind);
        else games.push(ev!.kind);
      }
      if (ev) expect(i).toBeLessThan(ev.until);
    }
    expect(incidents).toEqual(new Set(Object.keys(INCIDENTS)));
    expect(games).toEqual(["choice","pulse","code","relay","choice"]);
    expect(s.players[0].coins).toBe(160);
  });

  it("暗选第一票私存，休眠恢复后只结算一次；异选不算默契", () => {
    let s = play();
    event(s,"choice");
    respond(s,0,1);
    expect(() => respond(s,1,1)).toThrow();
    expect(coop(s).event?.taken).toBe(2);
    s = normalizeMatchState(JSON.parse(JSON.stringify(s)))!;
    respond(s,0);
    expect(s.players.map(p => p.coins)).toEqual([280,280]);
    expect(coop(s).synced).toBe(true);
    expect(() => action(s, {type:"event", at:0, value:0})).toThrow();
    s = play();
    event(s,"choice");
    respond(s,1);
    respond(s,0,1);
    expect(s.players.map(p => p.coins)).toEqual([160,220]);
    expect(s.dorms[0].lightning).toBe(6);
    expect(coop(s).synced).toBeUndefined();
  });

  it("同步只计同拍两席，601ms 不计，600ms 命中，重发无效", () => {
    const s = play();
    const ev = event(s,"pulse");
    expect(() => respond(s,4)).toThrow();
    for (const i of [4,7,10]) {
      s.elapsed = i;
      respond(s,i,0,i*1000);
      expect(() => respond(s,i,0,i*1000+1)).toThrow();
      respond(s,i,1,i*1000+(i === 4 ? 601 : 600));
      if (i === 4) expect(ev.step).toBeUndefined();
    }
    expect(coop(s).synced).toBe(true);
    expect(s.players[1].coins).toBe(260);
  });

  it("密码必须分角色逐位提示，拒绝抢答、旧步数和错误答案", () => {
    const s = play();
    const ev = event(s,"code"), answer = s.eventSecret!.code!;
    expect(() => respond(s,answer[0],1)).toThrow();
    expect(() => respond(s,3,1)).toThrow();
    for (let i = 0; i < 3; i++) {
      respond(s,3);
      expect(ev.hint).toBe(answer[i]);
      expect(() => respond(s,answer[i])).toThrow();
      respond(s,answer[i],1);
      expect(() => action(s,{type:"event",at:0,value:3,step:i})).toThrow();
    }
    expect(coop(s).synced).toBe(true);
    const wrong = play();
    event(wrong,"code");
    respond(wrong,3);
    respond(wrong,(wrong.eventSecret!.code![0]+1)%3,1);
    expect(coop(wrong).event).toBeUndefined();
    expect(wrong.players[0].coins).toBe(160);
  });

  it("接力必须同格交接再由另一人送回", () => {
    const s = play(), ev = event(s,"relay");
    map(s).stunnedUntil = 99;
    leave(s); leave(s,1);
    go(s,SITES.relay![0]); walk(s,routes(HOME)[SITES.relay![0]]);
    expect(ev.holder).toBe(0);
    go(s,TRANSFER); go(s,TRANSFER,1); walk(s,routes(TRANSFER)[SITES.relay![0]]);
    expect(ev.holder).toBe(1);
    go(s,HOME,1); walk(s,1);
    expect(coop(s).synced).toBe(true);
    expect(s.players.map(p => p.coins)).toEqual([320,320]);
  });
});

describe("P9-B · 走廊", () => {
  it("两人同板无效，分别踩住解锁，争抢只装一次，回床才发", () => {
    const s = play();
    map(s).stunnedUntil = 99;
    leave(s); leave(s,1);
    go(s,PLATES[0]); go(s,PLATES[0],1); walk(s,4);
    expect(coop(s).chest).toBe("locked");
    go(s,PLATES[1],1); walk(s,2);
    expect(coop(s).chest).toBe("open");
    go(s,CHEST); go(s,CHEST,1); walk(s,4);
    expect(map(s).out.map(r => r?.treasure)).toEqual([260,undefined]);
    expect(s.players[0].coins).toBe(160);
    go(s,HOME); walk(s,4);
    expect(s.players[0].coins).toBe(420);
    expect(coop(s).chest).toBe("taken");
  });

  it("6 秒预警后只追未回床者，柜内会被抓，回床再出不入名单", () => {
    const s = play();
    map(s).stunnedUntil = 99;
    leave(s); leave(s,1);
    go(s,LOCKERS[3]); go(s,HOME,1);
    s.elapsed = 1;
    tickEvents(s);
    expect(coop(s).inspection?.at).toBe(7);
    walk(s,2);
    expect(map(s).out[0]?.hidden).toBe(true);
    s.elapsed = 6;
    tickEvents(s);
    expect(coop(s).inspection?.caught).toBeUndefined();
    s.elapsed = 7;
    tickEvents(s);
    expect(coop(s).inspection?.caught).toBe(1);
    leave(s,1);
    walk(s,routes(campus.warden)[LOCKERS[3]]);
    expect(map(s).out[0]?.downUntil).toBe(31);
    expect(s.players[1].alive).toBe(true);
    tickEvents(s);
    expect(coop(s).inspection).toBeUndefined();
    expect(coop(s).inspectReady).toBe(66);
  });

  it.each(["red","meteor"] as const)("%s 走廊奖励可抢，过期不再拾取", kind => {
    const s = play(), ev = event(s,kind);
    map(s).stunnedUntil = 99;
    leave(s); leave(s,1);
    for (const seat of [0,1]) go(s,SITES[kind]![0],seat);
    walk(s,routes(HOME)[SITES[kind]![0]]);
    expect(map(s).out.map(r => r?.treasure)).toEqual([kind === "red" ? 200 : 100,undefined]);
    s.elapsed = ev.until;
    tickEvents(s);
    go(s,SITES[kind]![1],1); walk(s,routes(SITES[kind]![0])[SITES[kind]![1]]);
    expect(map(s).out[1]?.treasure).toBeUndefined();
  });

  it.each(["outage","help"] as const)("%s 走到目标才恢复供电或获得支援", kind => {
    const s = play();
    event(s,kind);
    leave(s);
    map(s).stunnedUntil = 99;
    go(s,SITES[kind]![0]);
    walk(s,1);
    expect(coop(s).event).toBeDefined();
    walk(s,routes(HOME)[SITES[kind]![0]]-1);
    expect(coop(s).event).toBeUndefined();
    expect(s.dorms[0].lightning).toBe(kind === "outage" ? 12 : 0);
    expect(s.duo!.team.rapidUntil).toBe(kind === "help" ? 10 : 0);
  });

  it("抵达的同一秒过期，不能趁最后一次移动拿走宝物", () => {
    const s = play(), ev = event(s,"meteor");
    leave(s);
    go(s,SITES.meteor![1]);
    walk(s,routes(HOME)[SITES.meteor![1]]-1);
    s.elapsed = ev.until;
    walk(s,1);
    expect(map(s).out[0]?.cell).toBe(SITES.meteor![1]);
    expect(map(s).out[0]?.treasure).toBeUndefined();
  });

  it("密室陷阱倒地，安全分支给暂存金，灵媒另见隐藏宝物", () => {
    for (const danger of [false,true]) {
      const s = play("medium");
      const ev = event(s,"vault");
      expect(ev.danger).toBe(s.eventSecret!.danger);
      s.eventSecret!.danger = danger;
      map(s).stunnedUntil = 99;
      leave(s);
      go(s,SITES.vault![0]); walk(s,routes(HOME)[SITES.vault![0]]);
      expect(s.players[0].alive).toBe(!danger);
      if (danger) continue;
      go(s,HIDDEN); walk(s,3);
      expect(map(s).out[0]?.treasure).toBe(500);
      go(s,HIDDEN); walk(s,1);
      expect(map(s).out[0]?.treasure).toBe(500);
    }
  });

  it("小偷鬼只带走未取的流星，已经装包的物资不会丢", () => {
    const s = play(), ev = event(s,"meteor");
    map(s).stunnedUntil = 99;
    leave(s);
    go(s,SITES.meteor![1]); walk(s,5);
    expect(map(s).out[0]?.treasure).toBe(100);
    // 首次移动后最近的剩余流星在西南，每 5 步走一格。
    walk(s,5 * routes(ev.thief!)[SITES.meteor![2]] - 1);
    expect(ev.taken).toBe(2);
    walk(s,1);
    expect(ev.taken).toBe(6);
    expect(map(s).out[0]?.treasure).toBe(100);
  });

  it.each(["outage","help"] as const)("%s 手电或食物只能在外使用一次，可引开追兵", kind => {
    const s = play(), ev = event(s,kind);
    expect(() => respond(s,4)).toThrow();
    leave(s);
    map(s).patrol = PLATES[0];
    map(s).chase = 0;
    respond(s,4);
    expect(() => respond(s,4)).toThrow();
    expect(map(s).chase).toBeUndefined();
    expect(ev.diversion?.until).toBe(5);
    go(s,PLATES[0]); walk(s,8);
    expect(s.players[0].alive).toBe(true);
    expect(map(s).patrol).not.toBe(PLATES[0]);
  });

  it("捉迷藏鬼只点一次名，柜内安全，站在路上的人倒下", () => {
    const s = play(), ev = event(s,"red");
    map(s).stunnedUntil = 99;
    leave(s); leave(s,1);
    go(s,LOCKERS[3]); go(s,PLATES[1],1);
    walk(s,4);
    s.elapsed = ev.at + 12;
    walk(s,1);
    expect(s.players.map(p => p.alive)).toEqual([true,false]);
    go(s,TRANSFER); walk(s,1);
    expect(s.players[0].alive).toBe(true);
  });

  it("假搭档会追人，碰到后进入可背回的倒地状态", () => {
    const s = play();
    const ev = event(s,"mimic");
    leave(s);
    ev.fake = TRANSFER;
    go(s,TRANSFER); walk(s,1);
    expect(coop(s).chased).toBe(true);
    expect(map(s).out[0]?.downUntil).toBe(24);
  });

  it("普通追击、背人写入本局标志；护士延长巡逻鬼停顿", () => {
    const s = play();
    leave(s); go(s,FINDS[2].at); walk(s,25);
    expect(coop(s).chased).toBe(true);
    leave(s,1); go(s,FINDS[2].at,1); walk(s,routes(HOME)[FINDS[2].at]);
    action(s,{type:"carry"},1);
    expect(coop(s).carried).toBe(true);
    expect(map(s).stunnedUntil).toBe(11);
  });

  it("护士可相邻急救，倒地者保留背包，无需消耗破门救援", () => {
    const s = play();
    leave(s); go(s,FINDS[2].at); walk(s,25);
    const aid = () => action(s,{type:"gesture",kind:"aid"},1);
    expect(aid).toThrow();
    leave(s,1); go(s,FINDS[2].at,1); walk(s,routes(HOME)[FINDS[2].at]);
    aid();
    expect(s.players[0]).toMatchObject({alive:true,inBed:false});
    expect(map(s).out[0]?.downUntil).toBeUndefined();
    expect(map(s).out[0]?.bag).toEqual([2]);
    expect(coop(s).ready[1]).toBe(30);
    expect(s.duo!.team.revives).toBe(2);
  });

  it("牵手联动目标，搭档可主动松开，倒地不能隔空牵手", () => {
    const s = play();
    leave(s);
    expect(() => action(s,{type:"gesture",kind:"hand"})).toThrow();
    leave(s,1);
    action(s,{type:"gesture",kind:"hand"});
    go(s,PLATES[1]); walk(s,2);
    expect(map(s).out.map(r => r?.cell)).toEqual([PLATES[1],PLATES[1]]);
    go(s,HOME,1); walk(s,2);
    expect(coop(s).hands).toBeUndefined();
    expect(map(s).out[0]?.cell).toBe(PLATES[1]);
  });
});

describe("P9-B · 战斗、协商与职业", () => {
  it("停电停止射击，红月提高实际承伤，时停阻止进攻与巡逻", () => {
    const s = play();
    s.wave = 1;
    spawnDuoWave(s,"brute");
    const g = s.ghosts[0], d = s.dorms[0], hp = d.doorHp;
    g.y = 15;
    action(s,{type:"build",x:31,y:16,kind:"turret"});
    s.elapsed = 1;
    const ev = event(s,"outage");
    fightDuo(s);
    expect(g.hp).toBe(g.maxHp);
    expect(d.doorHp).toBe(hp-10);
    ev.kind = "red";
    fightDuo(s);
    expect(d.doorHp).toBe(hp-22);
    expect(g.hp).toBeLessThan(g.maxHp);
    ev.kind = "freeze";
    leave(s);
    const before = map(s).patrol;
    walk(s,20);
    fightDuo(s);
    expect(map(s).patrol).toBe(before);
    expect(d.doorHp).toBe(hp-22);
  });

  it("敲门可拒绝不生效，主动应门才触发商人或伏击", () => {
    for (const danger of [true,false]) {
      const s = play();
      const ev = event(s,"knock");
      expect(ev.danger).toBeUndefined();
      s.eventSecret!.danger = danger;
      expect(s.ghosts).toHaveLength(0);
      respond(s,0);
      expect(s.ghosts).toHaveLength(danger ? 1 : 0);
      expect(s.players[1].coins).toBe(danger ? 160 : 260);
    }
  });

  it("漏水收入减半，需要两人分工，不能代点", () => {
    const s = play();
    event(s,"leak");
    const d = s.dorms[0];
    d.bedLevel = 2;
    produceDuo(s); produceDuo(s);
    const before = s.players[0].coins! - 160;
    respond(s,0);
    expect(() => respond(s,1)).toThrow();
    respond(s,1,1);
    expect(d.lightning).toBe(15);
    produceDuo(s);
    expect(s.players[0].coins).toBe(160 + before * 2);
  });

  it("拍卖必须同意同一物品，余额不足不扣，离席撤销授权", () => {
    const s = play(), ev = event(s,"auction");
    respond(s,1); respond(s,0,1);
    expect(s.players[1].coins).toBe(160);
    s.players[0].coins = 59;
    expect(() => respond(s,1,1)).toThrow();
    expect(s.players[1].coins).toBe(160);
    s.players[0].coins = 60;
    respond(s,1,1);
    expect(s.players.map(p => p.coins)).toEqual([0,100]);
    expect(s.duo!.team.guardUntil).toBe(15);
    expect(() => action(s,{type:"event",at:ev.at,value:1})).toThrow();
    const t = play(), auction = event(t,"auction");
    respond(t,0);
    releaseSeats(t,new Set(["a"]),"leave");
    expect(auction.votes).toEqual([-1,-1]);
  });

  it("工程师建造和维修站加成，商人收入与开盒折扣", () => {
    const s = play("engineer","merchant");
    action(s,{type:"build",x:31,y:16,kind:"repair"});
    action(s,{type:"night-box",expected:0},1);
    expect(s.players.map(p => p.coins)).toEqual([75,152]);
    const d = s.dorms[0];
    d.doorHp -= 100;
    const hp = d.doorHp;
    produceDuo(s);
    expect(s.players[1].coins! - s.players[0].coins!).toBe(79);
    const fast = d.doorHp - hp;
    coop(s).jobs[0] = "scout";
    produceDuo(s);
    expect(fast).toBe(Math.ceil((d.doorHp - hp - fast)*1.5));
  });

  it("探险家加速多一格，守护者施法同时保护门床与走廊", () => {
    const s = play("scout","guardian");
    leave(s);
    go(s,FINDS[3].at);
    walk(s,5);
    expect(map(s).out[0]?.bag).toEqual([3]);
    action(s,{type:"skill",skill:"rapid"},1);
    expect(s.duo!.team).toMatchObject({guardUntil:3,bedShieldUntil:3});
    expect(map(s).stunnedUntil).toBe(3);
    for (const i of [2,0,1]) { go(s,FINDS[i].at); walk(s,16); }
    expect(map(s).out[0]?.bag).toEqual([3,2,0]);
  });

  it("只能转交自己安放的设备，不复制建筑或刷新冷却", () => {
    const s = play();
    action(s,{type:"build",x:31,y:16,kind:"turret"});
    const [item] = s.dorms[0].buildings;
    const a = {type:"gesture",kind:"equipment",building:item.id} as const;
    expect(() => action(s,a,1)).toThrow();
    action(s,a);
    expect(item.builtBy).toBe(1);
    expect(s.dorms[0].buildings).toHaveLength(1);
    expect(() => action(s,a)).toThrow();
    s.elapsed = 12;
    expect(() => action(s,a)).toThrow();
    expect(coop(s).ready[0]).toBe(12);
  });

  it("互动各席冷却独立，护士拥抱双倍，不可刷赠金或修复破门", () => {
    const s = play(), d = s.dorms[0];
    d.bedHp -= 130;
    d.doorHp -= 100;
    action(s,{type:"gesture",kind:"hug"},1);
    expect(d.bedHp).toBe(d.bedMaxHp - 10);
    expect(d.doorHp).toBe(d.doorMaxHp - 20);
    action(s,{type:"gesture",kind:"gift"});
    expect(s.players.map(p => p.coins)).toEqual([110,210]);
    expect(s.duo!.team.stats[1].income).toBe(0);
    expect(() => action(s,{type:"gesture",kind:"gift"})).toThrow();
    s.elapsed = 12;
    d.doorHp = 0;
    action(s,{type:"gesture",kind:"hug"});
    expect(d.doorHp).toBe(0);
    action(s,{type:"gesture",kind:"quilt"},1);
    expect(s.duo!.team.bedShieldUntil).toBe(15);
    s.elapsed = 24;
    action(s,{type:"gesture",kind:"pat"});
    action(s,{type:"gesture",kind:"pillow"},1);
    expect(s.players[1].coins).toBe(216);
    expect(map(s).stunnedUntil).toBe(26);
  });
});
