import { describe, expect, it } from "vitest";
import { DUO_LAYOUT } from "../src/game/duo";
import { campus } from "../src/game/explore";
import { FOCUS, GOODS, ammoPower, baseStock, rare, springPower, voltage, wearable, type Good } from "../src/game/run";
import type { ClientAction, MatchState } from "../src/game/types";
import { applyAction, normalizeMatchState, setSeed, syncMovement, tick } from "../worker/game";
import { comboStrike, fightDuo } from "../worker/game/duo-combat";
import { produceDuo } from "../worker/game/duo-economy";
import { recall } from "../worker/game/duo-explore";
import { beginLedger, closeLedger, repairDoor } from "../worker/game/run";
import { room } from "./run-sim";

const act = (s: MatchState, action: ClientAction) => applyAction(s, "a", action);
const spot = { x:31, y:16 };

function battle(...gear: Good[]) {
  const s = room(7);
  act(s, {type:"summon",wave:1});
  const run = s.duo!.run!, m = run.mix!, [a,b] = run.shops, d = s.dorms[0];
  a.gear = gear.slice(0,2);
  b.gear = gear.slice(2);
  s.elapsed = 1;
  const g = Object.assign(s.ghosts[0], { y:DUO_LAYOUT.entry.y, hp:10000, maxHp:10000, attack:100 });
  return { s, run, m, a, b, d, g, team:s.duo!.team };
}

describe("混搭集市", () => {
  it("未升级 P12 存档只出原目录，不允许使用意向", () => {
    const seen = new Set<Good>();
    for (let seed=1; seed<=100; seed++) {
      const s = normalizeMatchState(JSON.parse(JSON.stringify(room(seed,false,false))))!;
      const run = s.duo!.run!;
      expect(run.mix).toBeUndefined();
      expect(()=>act(s,{type:"market",op:"focus",focus:"gate",revision:1})).toThrow("意向");
      for (const shop of run.shops) for (const item of shop.offers) seen.add(item!);
    }
    expect(seen).toEqual(new Set(baseStock));
  });

  it("意向只选新普通货，锁货保留，稀有位置与无意向逐种子一致", () => {
    const specials = new Set<Good>();
    for (let seed=1; seed<=160; seed++) {
      const s = room(seed), control = structuredClone(s);
      const [a,b] = s.duo!.run!.shops, before = structuredClone(b);
      const fixed = a.offers[0];
      for (const state of [s,control]) act(state,{type:"market",op:"lock",slot:0,revision:1});
      act(s,{type:"market",op:"focus",focus:"gate",revision:2});
      expect(s.players[0].coins).toBe(145);
      act(s,{type:"market",op:"roll",revision:3});
      act(control,{type:"market",op:"roll",revision:2});
      expect(b).toEqual(before);
      expect(a.offers[0]).toBe(fixed);
      expect(new Set(a.offers).size).toBe(4);
      const goods = a.offers as Good[];
      expect(goods.map(rare)).toEqual((control.duo!.run!.shops[0].offers as Good[]).map(rare));
      const normal = goods.slice(1).filter(k=>!rare(k));
      if (normal[0]) expect(FOCUS.gate.items).toContain(normal[0]);
      if (normal[1]) expect(GOODS[normal[1]].cost).toBeLessThanOrEqual(150);
      for (const k of goods.filter(rare)) specials.add(k);
    }
    expect(specials).toEqual(new Set(["prism","storm","heart","anvil","comet"]));
  });

  it("同组全穿戴时回退可用装备，非法意向和过期操作无副作用", () => {
    const { s, a } = battle("spikes","ruby","spring");
    const malformed = JSON.parse('{"type":"market","op":"focus","focus":"bad","revision":1}');
    expect(()=>act(s,malformed)).toThrow("意向");
    act(s,{type:"market",op:"focus",focus:"gate",revision:1});
    expect(()=>act(s,{type:"market",op:"roll",revision:1})).toThrow("更新");
    expect(s.players[0].coins).toBe(360);
    act(s,{type:"market",op:"roll",revision:2});
    const items = a.offers as Good[];
    expect(wearable(items.find(k=>!rare(k))!)).toBe(true);
    for (const key of FOCUS.gate.items) expect(items).not.toContain(key);
  });

  it("双端抢同一件时仅先到方成交，另一席解锁下架，重连保留计数", () => {
    const { s, a, b, m } = battle("dynamo","watch");
    a.offers[0] = b.offers[0] = "magazine";
    b.locked = 1;
    Object.assign(m, { sparks:4, rewinds:3 });
    const purchase = {type:"market",op:"buy",slot:0,replace:1,revision:1} as const;
    act(s,purchase);
    expect(()=>applyAction(s,"b",purchase)).toThrow("更新");
    expect([b.locked,b.offers[0],s.players[1].coins]).toEqual([0,null,360]);
    expect(a.gear).toEqual(["dynamo","magazine"]);
    expect(m).toMatchObject({ sparks:4, rewinds:3 });
    const saved = normalizeMatchState(JSON.parse(JSON.stringify(s)))!;
    expect(saved.duo!.run).toEqual(s.duo!.run);
    expect(()=>act(saved,purchase)).toThrow("更新");
  });

  it.each(["spring","magazine","lantern","rime"] as const)("换下 %s 当场清掉专属储备，其余保留", key => {
    const { s, m, a } = battle(key,"watch");
    Object.assign(m,{ charge:80, ammo:3, parcels:2, ward:170, frostUntil:8, rewinds:4 });
    a.offers[0] = "vault";
    const buy = {type:"market",op:"buy",revision:1,slot:0} as const;
    expect(()=>act(s,buy)).toThrow("替换");
    expect(m).toMatchObject({charge:80, ammo:3, parcels:2, ward:170, frostUntil:8});
    act(s,{...buy,replace:0});
    expect(m).toMatchObject({
      charge:key==="spring"?0:80, ammo:key==="magazine"?0:3,
      parcels:key==="lantern"?0:2, ward:key==="lantern"?0:170,
      frostUntil:key==="rime"?0:8, rewinds:4,
    });
  });
});

describe("效果按实际战果计一次", () => {
  it("维修按缺口蓄力，反伤先结算，吸血只供下一击，回震不再吸血", () => {
    const { s, a, m, d, g, run } = battle("spring","spikes","ruby");
    act(s,{type:"build",kind:"repair",...spot});
    d.doorLevel=6;
    expect(springPower(d)).toBe(4);
    d.buildings[0].level=3;
    expect(springPower(d)).toBe(8);
    d.doorHp-=50;
    a.offers[0]="kit";
    act(s,{type:"market",op:"buy",revision:1,slot:0});
    expect(m.charge).toBe(50);
    fightDuo(s);
    expect(run.reflected?.damage).toBe(420);
    expect(m.counter?.damage).toBe(400);
    expect(g.hp).toBe(9180);
    expect(d.doorHp).toBe(d.doorMaxHp-70+25);
    expect(m.charge).toBe(25);
    d.buildings.length=0;
    s.elapsed=3;
    fightDuo(s);
    expect(m.counter?.damage).toBe(100);
    expect(m.charge).toBe(25);
  });

  it("升级回满不蓄力，蓄力有上限，破门不复活", () => {
    const { s, d, m, g } = battle("spring","spikes","ruby");
    d.doorHp=1;
    act(s,{type:"upgrade-door",expectedLevel:1});
    expect(m.charge).toBe(0);
    d.doorHp=1;
    repairDoor(s,900);
    expect(m.charge).toBe(400);
    g.attack=5000;
    fightDuo(s);
    expect([d.doorHp,m.charge,repairDoor(s,999)]).toEqual([0,0,0]);
    expect(m.counter?.damage).toBe(1600);
  });

  it("双方暴富叠弹，空射不耗，多塔多目标只用一弹，床级和矿晶同时进化", () => {
    const { s, d, g, run, m } = battle("magazine","vein");
    for(let i=0;i<3;i++) {
      setSeed(s,7);
      produceDuo(s);
    }
    expect(m.ammo).toBe(4);
    fightDuo(s);
    expect(m.ammo).toBe(4);
    act(s,{type:"build",kind:"turret",...spot});
    act(s,{type:"build",kind:"turret",x:33,y:16});
    d.bedLevel=4;
    expect(ammoPower(run,d)).toBe(35);
    run.crystals=12;
    expect(ammoPower(run,d)).toBe(55);
    s.ghosts.push({...g,id:"second"});
    setSeed(s,1);
    fightDuo(s);
    expect(m.ammo).toBe(3);
    expect(s.ghosts.map(x=>x.hp)).toEqual([10000-37,10000-74]);
  });

  it("转账、赠塔、售塔、开波金和结息不装弹", () => {
    const {s, m, d} = battle("magazine");
    act(s,{type:"build",kind:"turret",...spot});
    const id = d.buildings[0].id;
    act(s,{type:"gesture",kind:"equipment",building:id});
    applyAction(s,"b",{type:"sell",expectedId:id,expectedLevel:1,...spot});
    applyAction(s,"b",{type:"gesture",kind:"gift"});
    closeLedger(s,true);
    act(s,{type:"summon",wave:2});
    expect(m.ammo).toBe(0);
  });

  it("引雷多目标每秒一次，每波六次，存电加成从下一轮炮火起算", () => {
    const { s, g, d, m, run } = battle("scope","dynamo","anvil");
    act(s,{type:"build",kind:"turret",...spot});
    d.lightning=96;
    s.ghosts.push({...g,id:"second"});
    for (let i=1; i<=8; i++) {
      s.elapsed=i;
      setSeed(s,7);
      fightDuo(s);
      if (i===1) expect(s.ghosts.map(x=>x.hp)).toEqual([9970,9970]);
    }
    expect([m.sparks,d.lightning,voltage(run,d)]).toEqual([6,120,4]);
    d.lightning=1100;
    expect(voltage(run,d)).toBe(20);
    beginLedger(s,0);
    expect(m.sparks).toBe(0);
  });

  it("信标在火力全开时按目标追加伤害，封顶不受暴击放大", () => {
    const { s, g } = battle("comet","scope");
    g.hp=g.maxHp=500000;
    act(s,{type:"build",kind:"turret",...spot});
    applyAction(s,"b",{type:"skill",skill:"rapid"});
    setSeed(s,7);
    fightDuo(s);
    expect(g.hp).toBe(500000-4000-60);
    s.elapsed+=7;
    setSeed(s,7);
    fightDuo(s);
    expect(g.hp).toBe(500000-4000-60-30);
  });

  it("霜花接合击，减速击杀回拨最多四次，不刷新合击，不能重复领奖", () => {
    const {s,g,m,team,run}=battle("watch","rime");
    s.ghosts=Array.from({length:6},(_,i)=>({...g,id:"chill"+i,hp:1,treasure:undefined}));
    act(s,{type:"skill",skill:"guard"});
    applyAction(s,"b",{type:"skill",skill:"rapid"});
    expect(m.rewinds).toBe(4);
    expect(team.readyAt).toEqual({guard:17,rapid:17});
    expect(team.comboReadyAt).toBe(41);
    expect(run.drops).toBe(48);
    comboStrike(s);
    expect(run.drops).toBe(48);
    beginLedger(s,0);
    expect(m.rewinds).toBe(0);
  });

  it("霜花减速可引爆冰裂弹，结束即失效，回拨不会把已就绪技能推迟", () => {
    const {s,g,m,team}=battle("rime","ice","watch");
    act(s,{type:"build",kind:"turret",...spot});
    act(s,{type:"skill",skill:"guard"});
    setSeed(s,1);
    fightDuo(s);
    expect(g.hp).toBe(9984);
    team.readyAt.guard=2;
    g.hp=1;
    fightDuo(s);
    expect(team.readyAt).toEqual({guard:1,rapid:0});
    s.elapsed=9;
    s.ghosts=[{...g,hp:1}];
    team.readyAt.guard=20;
    fightDuo(s);
    expect([m.rewinds,team.readyAt.guard]).toEqual([1,20]);
  });

  it("换装只影响自己的所选槽，非法或过期选择不会动储备和伙伴装备", () => {
    const {s,a,b,m}=battle("lantern","spring","rime","watch");
    Object.assign(m,{ward:80,parcels:2,frostUntil:10,charge:47,rewinds:3});
    const offer= a.offers.findIndex(k=>k && wearable(k) && GOODS[k].cost <= s.players[0].coins!);
    expect(offer).toBeGreaterThanOrEqual(0);
    const key=a.offers[offer]!;
    const buy={type:"market",op:"buy",revision:a.revision,slot:offer} as const;
    const original = structuredClone(s);
    for (const replace of [-1,2,.5,undefined]) expect(()=>act(s,{...buy,replace})).toThrow("替换");
    expect(s).toEqual(original);
    act(s,{...buy,replace:1});
    expect(a.gear).toEqual(["lantern",key]);
    expect(b.gear).toEqual(["rime","watch"]);
    expect(m).toMatchObject({ward:80,parcels:2,frostUntil:10,charge:0,rewinds:3});
    const result = structuredClone(s);
    expect(()=>act(s,{...buy,replace:0})).toThrow("更新");
    expect(s).toEqual(result);
  });

  it("探索组件到家才蓄盾，整挡不反伤，部分挡按余伤，下一波重置", () => {
    const s=room(5), run=s.duo!.run!, m=run.mix!, d=s.dorms[0];
    run.shops[1].gear=["lantern","spikes"];
    act(s,{type:"leave-bed"});
    act(s,{type:"explore-move",cell:campus.FINDS[3].at,wide:true});
    syncMovement(s,1400);
    expect(m.parcels).toBe(0);
    act(s,{type:"explore-move",cell:campus.HOME,wide:true});
    syncMovement(s,2800);
    expect(m.parcels).toBe(1);
    act(s,{type:"summon",wave:1});
    expect(m.ward).toBe(d.doorMaxHp/10);
    const g=Object.assign(s.ghosts[0],{ y:DUO_LAYOUT.entry.y, hp:999, attack:30 });
    s.elapsed=5;
    fightDuo(s);
    expect([g.hp,run.hurt,d.doorHp]).toEqual([999,false,d.doorMaxHp]);
    g.attack=m.ward+10;
    fightDuo(s);
    expect([m.ward,g.hp,run.hurt,d.doorHp]).toEqual([0,989,true,d.doorMaxHp-10]);
    closeLedger(s,true);
    act(s,{type:"summon",wave:2});
    expect(m.ward).toBe(0);
  });

  it("丢包和集市组件不蓄盾，战斗中带回最多存三份，不能在当波用", () => {
    const {s, a, m, d}=battle("lantern");
    a.offers[0]="scrap";
    act(s,{type:"market",op:"buy",revision:1,slot:0});
    act(s,{type:"leave-bed"});
    s.duo!.night!.explore!.out[0]!.bag=[0,1];
    recall(s);
    expect(m.parcels).toBe(0);
    act(s,{type:"leave-bed"});
    s.duo!.night!.explore!.out[0]!.bag=[0,1];
    act(s,{type:"explore-move",cell:campus.HOME,wide:true});
    tick(s,2000);
    expect([m.parcels,m.ward]).toEqual([3,0]);
    closeLedger(s,true);
    act(s,{type:"summon",wave:2});
    expect([m.parcels,m.ward]).toEqual([0,d.doorMaxHp*.3]);
  });
});
