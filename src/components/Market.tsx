import { useEffect, useRef, useState } from "react";
import { duoFloor, hasBoon } from "../game/duo";
import {
  FOCUS, GOODS, LOCK_COST, ammoPower, equipped, evolved, interest, rare, rerollCost, springPower,
  stock, voltage, wearable, type Focus, type Good, type Report,
} from "../game/run";
import type { ClientAction, DuoSeat, PublicMatchState } from "../game/types";
import "./market.css";

export function WaveResult({ report: r, seat }: {report: Report; seat: DuoSeat}) {
  const stats = r.stats[seat];
  return <div className="wave-result">
    <b>第 {r.wave} 波 · {r.defeated ? "首领击杀 +" + r.bounty : "战报"}　利息 +{r.interest[seat]}</b>
    <div>收入 {stats.income}　伤害 {stats.damage}　维修 {stats.repair}</div>
    <div>掉落 +{r.drops} · 抢开 +{r.early} · 速杀 +{r.speed} · 无伤 +{r.flawless}</div>
  </div>;
}

// 仅用于提示可组合的效果，不参与服务端伤害和购买判定。
const pairs: Partial<Record<Good, Good[]>> = {
  spikes: ["ruby", "storm", "anvil"], ruby: ["spikes", "spring"], storm: ["spikes", "ruby"],
  vein: ["magazine", "vault"], vault: ["vein"], magazine: ["vein", "scope", "ice"],
  scope: ["dynamo", "prism"], prism: ["scope"], dynamo: ["scope", "anvil"],
  ice: ["rime", "watch"], watch: ["rime", "comet"], rime: ["ice", "watch"],
  lantern: ["vein", "magazine"], spring: ["ruby", "kit"], anvil: ["dynamo", "spikes"],
  comet: ["watch", "surge"],
};

function effect(s: PublicMatchState, key: Good) {
  const duo = s.duo!, run = duo.run!, m = run.mix!, d = s.dorms[0];
  const thorns = hasBoon(duo, "thorns");
  const chill = duo.night?.gear.ice || d.buildings.some(b => b.kind === "frost") || m.frostUntil > s.elapsed;
  switch (key) {
    case "spring": return "蓄力 " + m.charge + "/400 · 回震 ×" + springPower(d);
    case "magazine": return "存弹 " + m.ammo + "/4 · 齐射 +" + ammoPower(run, d) + "%";
    case "lantern": return "门盾 " + m.ward + " · 下波 +" + m.parcels * 10 + "%";
    case "dynamo": return "本波引雷 " + m.sparks + "/6";
    case "watch": return "本波回拨 " + m.rewinds + "/4" + (chill ? "" : " · 等待减速");
    case "rime": return m.frostUntil > s.elapsed ? "全场减速 " + (m.frostUntil - s.elapsed) + " 秒" : "施放技能触发";
    case "anvil": return "存电 " + d.lightning + " · 炮火与反伤 +" + voltage(run, d) + "%";
    case "comet": return duo.team.rapidUntil > s.elapsed ? "追星生效中" : "等待火力全开";
    case "vein": return evolved(run, d) ? "金潮已觉醒" : "暴富率 20% · 矿晶 " + run.crystals + "/22";
    case "spikes": return "反伤 ×" + Number((Math.min(d.doorLevel, 12) * (thorns ? 1.6 : 1)).toFixed(1));
    case "ruby": case "storm": return thorns || equipped(run, "spikes") ? "随反伤触发" : "需门钉或荆棘门";
    case "ice": return chill ? "减速时炮伤 +35%" : "等待减速";
    default: return GOODS[key].desc;
  }
}

function pairing(key: Good, s: PublicMatchState) {
  const options = pairs[key];
  if (!options) return null;
  const partner = options.find(k => equipped(s.duo!.run!, k));
  return <small className="gear-pair" data-linked={!!partner}>
    {partner ? "可联动 · " + GOODS[partner].name : "可配 · " + GOODS[options[0]].name}
  </small>;
}

export function Market({ state: s, selfId, connected, act, close }: {
  state: PublicMatchState; selfId: string; connected: boolean; act: (a: ClientAction) => void; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [replace, setReplace] = useState<{ index:number; revision:number }>();
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const me = s.players.find(p => p.id === selfId)!, coins = me.coins ?? 0;
  const run = s.duo!.run!, shop = run.shops[me.duoSeat!], d = s.dorms[0];
  const disabled = !connected || !me.inBed || !me.alive;
  const revision = shop.revision;
  const other = run.shops[me.duoSeat ? 0 : 1];
  const roll = rerollCost(shop);
  const focus = shop.focus ?? "any";
  const worn = [...shop.gear, ...other.gear];
  return <dialog className="night-dialog market" ref={dialog} aria-labelledby="market-title" onCancel={close}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <section>
      <div className="duo-line">
        <h2 id="market-title">月下集市</h2>
        <b>{coins} 金</b>
        <button className="secondary dismiss" onClick={close}>关闭</button>
      </div>
      <div className="market-bank">
        <div>预计利息 <b>+{interest(run, coins)}</b> <small>每百金 +{equipped(run, "vault") ? 10 : 6} · 最多 25 份</small></div>
        <button className="reroll" disabled={disabled || coins < roll || shop.locked === 15}
          onClick={() => act({ type:"market", op:"roll", revision })}>刷新 {roll}金</button>
      </div>
      {run.mix && <div className="market-focus">
        <label>进货意向
          <select value={focus} disabled={disabled} onChange={e =>
            act({type:"market", op:"focus", revision, focus:e.target.value as Focus})}>
            {Object.entries(FOCUS).map(([key, v]) => <option key={key} value={key}>{v.name}</option>)}
          </select>
        </label>
        <small>下次换货 · 首件普通货优先<br />
          {FOCUS[focus].items.map(k => GOODS[k].name).join(" / ") || "随机装备 · 随时免费改选"}
        </small>
      </div>}
      <div className="market-cards">
        {shop.offers.map((key,i) => {
          if (!key) return <div className="empty-offer" key={i}>已售罄</div>;
          const item = GOODS[key];
          const locked = !!(shop.locked & 1 << i);
          const reason = item.type === "建筑" && d.buildings.length >= duoFloor(s.duo).length ? "满房" :
            key === "kit" && (!d.doorHp || d.doorHp === d.doorMaxHp) ? "无需修门" : "";
          const swap = wearable(key) && shop.gear.length === 2;
          return <article key={i} data-good={key} data-rare={rare(key)} data-locked={locked}>
            <small>{rare(key) ? "★ 稀有" : "◆ "}{item.type}</small>
            <b>{item.name}</b>
            <div>{item.desc}{run.mix && pairing(key, s)}</div>
            {swap && replace?.index === i && replace.revision === revision ?
              <div className="swap-gear">
                {run.mix && <small>花 {item.cost} 金，换下即失效</small>}
                {shop.gear.map((g,j) => <button key={g} disabled={disabled || coins < item.cost}
                  onClick={() => act({type:"market", op:"buy", revision, slot:i, replace:j})}>换下{GOODS[g].name}
                  {run.mix && <small>{effect(s, g)}</small>}
                </button>)}
                <button className="secondary" onClick={() => setReplace(undefined)}>取消</button>
              </div> :
              <footer>
                <button className="market-buy" disabled={disabled || !!reason || coins < item.cost}
                  onClick={() => swap ? setReplace({index:i, revision}) : act({type:"market", op:"buy", revision, slot:i})}>
                  {reason || item.cost + "金"}</button>
                <button className="secondary market-lock" aria-pressed={locked} disabled={disabled || (!locked && coins < LOCK_COST)}
                  onClick={() => act({type:"market", op:"lock", revision, slot:i})}>{locked ? "解锁" : "锁" + LOCK_COST}</button>
              </footer>}
          </article>;
        })}
      </div>
      <small>休整自动换货，锁定跨波保留。效果全队共享，同名限一件。换下不退款，蓄力清空。</small>
      <div className="market-loadout">
        <b>我的装备 · {shop.gear.length}/2</b>　{shop.gear.map(k => GOODS[k].name).join(" / ") || "空"}
        <div>搭档　{other.gear.map(k => GOODS[k].name).join(" / ") || "空"}</div>
        <div>矿晶 {run.crystals}/22 · {evolved(run,d) ? "金潮已觉醒" : "矿脉 + 满级矿机 + 22 晶"}</div>
        <small>结算取两人较高存款，每 500 金攒 1 晶，上限 4。探索带回组件也得矿晶。觉醒后每 3 秒按两人存款的 45% 轰击全场，最高 14000，不扣钱。</small>
        {run.mix ? <>
          <div className="gear-effects">
            {worn.map(k => <div key={k} data-equipped={k}>
              <b>{GOODS[k].name}</b><span>{effect(s, k)}</span>
            </div>)}
          </div>
          <details className="gear-book">
            <summary>装备图鉴 · 查看触发条件与搭配</summary>
            {stock.filter(wearable).map(k => <div key={k}>
              <b>{rare(k) && "★ "}{GOODS[k].name}</b> · {equipped(run,k) ? "已装备" : GOODS[k].cost + " 金"}
              <small>{GOODS[k].desc}</small>{pairing(k,s)}
            </div>)}
          </details>
        </> : <details><summary>查看全队效果</summary>
          {worn.map(k => <small key={k}>{GOODS[k].name} · {GOODS[k].desc}</small>)}
        </details>}
      </div>
    </section>
  </dialog>;
}
