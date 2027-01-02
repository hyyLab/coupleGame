import { describe, expect, it } from "vitest";
import { applyAction, createMatch, normalizeMatchState, syncMovement, tick } from "../worker/game";
import { BATTLE, BOSS_AT, BOSS_LIFE, GOODS, PREP, REST, evolved, interest, refund, stock } from "../src/game/run";
import { DUO_LAYOUT, duoFloor, freeFloor, occupied, fixtureAt } from "../src/game/duo";
import { personalRate } from "../src/game/coop";
import { campus } from "../src/game/explore";
import type { ClientAction, MatchState } from "../src/game/types";
import { room, simulate } from "./run-sim";

function advance(s: MatchState, seconds: number) {
  for (let i=0; i<seconds; i++) tick(s, 6000 + (s.elapsed + 1) * 1000);
}
const act = (s: MatchState, a: ClientAction) => applyAction(s, "a", a);
const spot = { x:31, y:16 };
function wave(seed = 7) {
  const s = room(seed);
  act(s, {type:"summon", wave:1});
  return s;
}

describe("P12 分段战斗", () => {
  it("旧局不补字段，单方声明不能绕过 P10", () => {
    const s = createMatch("AB12","duo");
    s.players = ["a","b"].map(id=>({id,name:id,ready:true,alive:true}));
    act(s,{type:"start",night:true,blind:true,p9:true,p9b:true,p12:true});
    expect(normalizeMatchState(structuredClone(s))!.duo?.run).toBeUndefined();
    expect(()=>act(s,{type:"summon",wave:1})).toThrow();
  });

  it("发育期无怪，首领准时出现，超时只守住不领击杀钱", () => {
    const s = room(5);
    advance(s,PREP-1);
    expect([s.ghosts.length,s.interLeft]).toEqual([0,1]);
    advance(s,1+BOSS_AT);
    expect(s.ghosts.find(g=>g.id==="boss")?.maxHp).toBe(BOSS_LIFE[0]);
    s.duo!.team.guardUntil = s.elapsed+BATTLE;
    advance(s,BATTLE-BOSS_AT);
    expect(s.duo!.run!.last).toMatchObject({wave:1,defeated:false,bounty:0,speed:0});
    expect(s.interLeft).toBe(REST);
    expect(s.ghosts).toEqual([]);
    advance(s,REST);
    expect([s.interLeft,s.wave]).toEqual([0,2]);
  });

  it("第零秒抢开只奖一次，合击可杀首领并立即结息，休整不重复领奖", () => {
    const s = wave(), r = s.duo!.run!;
    expect(s.players.map(p=>p.coins)).toEqual([360,360]);
    expect(()=>applyAction(s,"b",{type:"summon",wave:1})).toThrow();
    s.duo!.team.guardUntil = BATTLE;
    advance(s,BOSS_AT);
    const boss = s.ghosts.find(g=>g.id==="boss")!;
    boss.hp=100;
    s.ghosts=[boss];
    const before = s.players[0].coins!;
    const bonus = interest(r,before);
    act(s,{type:"skill",skill:"guard"});
    applyAction(s,"b",{type:"skill",skill:"rapid"});
    expect(r.last).toMatchObject({defeated:true,early:200,flawless:60,bounty:95,speed:120});
    expect(s.players[0].coins).toBe(before+bonus+60+95+120);
    expect(s.ghosts.length).toBe(0);
    advance(s,3);
    expect(s.interLeft).toBe(REST-3);
    expect(()=>act(s,{type:"summon",wave:1})).toThrow();
    act(s,{type:"summon",wave:2});
    expect(r.early).toBe(29*7);
  });

  it("金鬼、宝箱鬼即死即付且不能重复结算", () => {
    const s = wave(), r = s.duo!.run!, e = s.duo!.night!.explore!;
    const g = s.ghosts[0];
    s.ghosts=[{...g,hp:1,treasure:"gold"},{...g,id:"loot",hp:1,treasure:"chest"}];
    act(s,{type:"skill",skill:"guard"});
    applyAction(s,"b",{type:"skill",skill:"rapid"});
    expect(r.drops).toBe(75);
    expect(s.players.map(p=>p.coins)).toEqual([435,435]);
    expect([e.p10!.parts,s.dorms[0].lightning,r.crystals]).toEqual([1,8,1]);
    advance(s,1);
    expect(r.drops).toBe(75);
  });

  it("棘轮与荆棘、吸血组合能独自反死首领，修满也不算无伤", () => {
    const s = wave(), r = s.duo!.run!, d = s.dorms[0];
    advance(s,BOSS_AT);
    const boss = s.ghosts.find(g=>g.id==="boss")!;
    Object.assign(boss,{ hp:700, attack:100, y:DUO_LAYOUT.entry.y, rage:0, chargeLeft:0 });
    s.ghosts=[boss];
    d.doorLevel=10;
    d.doorHp=d.doorMaxHp;
    r.shops[0].gear=["ruby","spikes"];
    s.duo!.team.picks.push({seat:0,name:"a",boon:"thorns",wave:1,auto:false});
    advance(s,1);
    expect(r.last).toMatchObject({flawless:0,defeated:true});
    expect(d.doorHp).toBe(d.doorMaxHp-70+42);
    expect(r.last!.stats.reduce((sum,t)=>sum+t.repair,0)).toBe(42);
  });

  it("八波后无尽继承钱包和装备，重开清空", () => {
    const s = simulate(7,"defense").s;
    expect(s.status).toBe("ended");
    const wallet = s.players.map(p=>p.coins), gear = s.duo!.run!.shops.flatMap(a=>a.gear);
    act(s,{type:"endless"});
    expect(s.players.map(p=>p.coins)).toEqual(wallet);
    expect(s.duo!.run!.shops.flatMap(a=>a.gear)).toEqual(gear);
    advance(s,REST);
    expect(s.wave).toBe(9);
    s.dorms[0].bedHp=0;
    advance(s,1);
    expect(s.endReason).toBe("bed-destroyed");
    act(s,{type:"restart"});
    expect(s.duo!.run).toBeUndefined();
  });
});

describe("P12 集市和结算", () => {
  it("独立锁定，付费刷新与重连不丢货，过期交易不扣费", () => {
    const s = room(9), [shop,other] = s.duo!.run!.shops;
    const before = structuredClone(other), key = shop.offers[1];
    const a = {type:"market", op:"lock", slot:1, revision:shop.revision} as const;
    act(s,a);
    expect(()=>act(s,a)).toThrow();
    act(s,{type:"market",op:"roll",revision:shop.revision});
    expect(shop.offers[1]).toBe(key);
    expect(s.players[0].coins).toBe(100);
    expect(other).toEqual(before);
    expect(normalizeMatchState(JSON.parse(JSON.stringify(s)))!.duo!.run).toEqual(s.duo!.run);
    act(s,{type:"summon",wave:1});
    s.duo!.team.guardUntil=BATTLE;
    advance(s,BATTLE);
    expect(shop.offers[1]).toBe(key);
    expect(shop.rolls).toBe(0);
  });

  it("无效索引、余额不足、满门急救都不改变货架或钱包", () => {
    const s = room(4), shop = s.duo!.run!.shops[0];
    shop.offers=["heart","kit","cell","gun"];
    for (const slot of [-1,1.2,0,1,4,NaN]) {
      const before = structuredClone(s);
      expect(()=>act(s,{type:"market",op:"buy",revision:shop.revision,slot})).toThrow();
      expect(s).toEqual(before);
    }
    act(s,{type:"market",op:"buy",revision:shop.revision,slot:2});
    expect(s.dorms[0].lightning).toBe(24);
    expect(s.players[0].coins).toBe(65);
    expect(()=>act(s,{type:"market",op:"buy",revision:shop.revision,slot:2})).toThrow();
  });

  it("跨席抢装备只成功一次，满两槽须显式替换", () => {
    const s = wave(), [shop,other] = s.duo!.run!.shops;
    shop.offers[0]=other.offers[0]="spikes";
    const buy = {type:"market",op:"buy",slot:0,revision:shop.revision} as const;
    act(s,buy);
    expect(()=>applyAction(s,"b",buy)).toThrow();
    expect(s.players[1].coins).toBe(360);
    other.gear=["ruby","scope"];
    other.offers[1]="vein";
    const change = {...buy,slot:1,revision:other.revision};
    expect(()=>applyAction(s,"b",change)).toThrow();
    applyAction(s,"b",{...change,replace:1});
    expect(other.gear).toEqual(["ruby","vein"]);
  });

  it("不同种子商品覆盖全目录，四格不重复", () => {
    const keys = new Set();
    for (let seed=1; seed<=90; seed++) for (const shop of room(seed).duo!.run!.shops) {
      expect(new Set(shop.offers).size).toBe(4);
      shop.offers.forEach(k=>keys.add(k));
    }
    expect(keys).toEqual(new Set(stock));
  });

  it("折价造塔、搭档升级、搬迁、赠送、回收全链路不增资", () => {
    const s = room(9), d = s.dorms[0];
    s.duo!.night!.coop!.jobs[0]="engineer";
    const build = {type:"build",kind:"turret",...spot} as const;
    act(s,build);
    const id = d.buildings[0].id;
    applyAction(s,"b",{type:"upgrade-building",...spot,expectedLevel:1,expectedId:id});
    const sale = {type:"sell",x:33,y:16,expectedId:id,expectedLevel:2} as const;
    act(s,{type:"relocate",id,fromX:31,fromY:16,x:33,y:16});
    act(s,{type:"gesture",kind:"equipment",building:id});
    expect(()=>act(s,sale)).toThrow();
    expect(()=>applyAction(s,"b",{...sale,expectedLevel:1})).toThrow();
    applyAction(s,"b",sale);
    expect(s.players.map(p=>p.coins)).toEqual([92,80+Math.floor(148*.65)]);
    expect(s.duo!.team.stats[1].income).toBe(0);
    act(s,{...build,x:33});
    expect(d.buildings[0].id).not.toBe(id);
    expect(()=>applyAction(s,"b",sale)).toThrow();
  });

  it("盲盒无虚构成本，市集只按实付退款，重建不能复用旧编号", () => {
    const s = room(2), shop = s.duo!.run!.shops[0], d = s.dorms[0];
    act(s,{type:"night-box",expected:0});
    expect(refund(d.buildings[0])).toEqual({cost:0,bolt:0});
    shop.offers[1]="rig";
    act(s,{type:"market",op:"buy",revision:shop.revision,slot:1});
    expect(refund(d.buildings[1])).toEqual({cost:Math.floor(GOODS.rig.cost*.65),bolt:0});
    expect(s.players[0].coins).toBe(0);
  });

  it("离床矿机独立产金，不消耗电。暴富仅加倍当秒收益", () => {
    const s = room(4), r = s.duo!.run!, d = s.dorms[0];
    r.shops[0].offers[0]="cell";
    act(s,{type:"market",op:"buy",revision:1,slot:0});
    act(s,{type:"build",kind:"mine",...spot});
    expect(refund(d.buildings[0])).toEqual({cost:0,bolt:13});
    act(s,{type:"leave-bed"});
    expect(personalRate(d,s.duo!,0,false)).toBe(1);
    let crits=0;
    for (let i=0;i<38;i++) {
      const before = s.players[0].coins!;
      advance(s,1);
      const rich = r.rich[0]===s.elapsed;
      crits+=Number(rich);
      expect(s.players[0].coins).toBe(before+(rich?2:1));
    }
    expect(crits).toBeGreaterThan(0);
    expect(d.lightning).toBe(4);
  });

  it("星标只进背包，回床结算一次，矿晶进化同时要求满级矿机和装备", () => {
    const s = room(5), r = s.duo!.run!, d = s.dorms[0];
    r.cache={site:3,gold:120};
    act(s,{type:"leave-bed"});
    act(s,{type:"explore-move",cell:campus.FINDS[3].at,wide:true});
    syncMovement(s,1400);
    expect(s.players[0].coins).toBe(160);
    expect(r.cache).toBeUndefined();
    act(s,{type:"explore-move",cell:campus.HOME,wide:true});
    syncMovement(s,2800);
    expect(s.players[0].coins).toBe(310);
    expect(r.crystals).toBe(1);
    r.crystals=22;
    r.shops[0].gear=["vein"];
    r.shops[0].offers[1]="rig";
    act(s,{type:"market",op:"buy",revision:1,slot:1});
    expect(evolved(r,d)).toBe(false);
    d.buildings[0].level=5;
    expect(evolved(r,d)).toBe(true);
  });

  it("新局商店成品跳过奇物，最后一格竞争失败不锁货、不扣款、不占编号", () => {
    // 正常货架里找一份可负担的成品。
    let s = room(1,false,true,true);
    for (let seed=2; !s.duo!.run!.shops[0].offers.includes("rig") && seed<100; seed++)
      s = room(seed,false,true,true);
    const duo=s.duo!, d=s.dorms[0], n=duo.night!, shop=duo.run!.shops[0];
    const slot=shop.offers.indexOf("rig");
    expect(slot).toBeGreaterThanOrEqual(0);
    act(s,{type:"night-box",expected:0});
    expect(refund(d.buildings[0])).toEqual({cost:0,bolt:0});
    const floor=duoFloor(duo), free=freeFloor(d,duo);
    expect(free.length+occupied(d,n)).toBe(floor.length);
    const action={type:"market",op:"buy",revision:shop.revision,slot} as const;
    const full=structuredClone(s);
    full.dorms[0].buildings.push(...free.map((cell,i)=>({...d.buildings[0],...cell,id:"existing-"+i})));
    const before=structuredClone(full);
    expect(()=>act(full,action)).toThrow("满");
    expect(full).toEqual(before);
    act(s,action);
    const rig=d.buildings[1];
    expect(rig.kind).toBe("mine");
    expect(fixtureAt(n,floor.findIndex(c=>c.x===rig.x && c.y===rig.y))).toBeUndefined();
    expect(refund(rig)).toEqual({cost:97,bolt:0});
  });

  it("八波守夜后第四盒仍是终点，重开才重新安放", () => {
    const match=Array.from({length:8},(_,i)=>simulate(i+1,"fire")).find(g=>
      g.win && g.s.players[0].inBed && g.s.duo!.night!.seats[0].boxes===4);
    expect(match).toBeDefined();
    const s=match!.s;
    const fixtures=structuredClone(s.duo!.night!.fixtures);
    act(s,{type:"endless"});
    advance(s,21);
    expect(()=>act(s,{type:"night-box",expected:4})).toThrow("已开完");
    expect(s.duo!.night!.fixtures).toEqual(fixtures);
    s.dorms[0].bedHp=0;
    advance(s,1);
    act(s,{type:"restart"});
    for (const p of s.players) p.ready=true;
    act(s,{type:"start",night:true,blind:true,p9:true,p9b:true,p10:true,p12:true,mix:true,field:true});
    expect(s.duo!.night!.fixtures).toEqual({});
    expect(s.duo!.night!.seats.map(t=>t.boxes)).toEqual([0,0]);
    expect(s.duo!.run!.expedition).toMatchObject({active:0,queued:0,receipts:[null,null]});
  });

  it("利息整百取整且封顶", () => {
    const r = room(3).duo!.run!;
    expect([99,100,2599,10000].map(x=>interest(r,x))).toEqual([0,6,150,150]);
    r.shops[0].gear=["vault"];
    expect(interest(r,2700)).toBe(250);
  });
});
