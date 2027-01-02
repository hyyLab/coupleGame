import { useEffect, useRef, useState } from "react";
import { duoFloor } from "../game/duo";
import { GOODS, LOCK_COST, equipped, evolved, interest, rare, rerollCost, wearable, type Report } from "../game/run";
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
      <div className="market-cards">
        {shop.offers.map((key,i) => {
          if (!key) return <div className="empty-offer" key={i}>已售罄</div>;
          const item = GOODS[key];
          const locked = !!(shop.locked & 1 << i);
          const reason = item.type === "建筑" && d.buildings.length >= duoFloor(s.duo).length ? "满房" :
            key === "kit" && (!d.doorHp || d.doorHp === d.doorMaxHp) ? "无需修门" : "";
          const swap = wearable(key) && shop.gear.length === 2;
          return <article key={i} data-rare={rare(key)} data-locked={locked}>
            <small>{rare(key) ? "★ 稀有" : "◆ "}{item.type}</small>
            <b>{item.name}</b>
            <div>{item.desc}</div>
            {swap && replace?.index === i && replace.revision === revision ?
              <div className="swap-gear">
                {shop.gear.map((g,j) => <button key={g} disabled={disabled || coins < item.cost}
                  onClick={() => act({type:"market", op:"buy", revision, slot:i, replace:j})}>换下{GOODS[g].name}</button>)}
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
      <small>每次休整换货。锁定保留至购买或解锁，同名装备全队限一件。换下后消失。</small>
      <div className="market-loadout">
        <b>我的装备 · {shop.gear.length}/2</b>　{shop.gear.map(k => GOODS[k].name).join(" / ") || "空"}
        <div>搭档　{other.gear.map(k => GOODS[k].name).join(" / ") || "空"}</div>
        <div>矿晶 {run.crystals}/22 · {evolved(run,d) ? "金潮已觉醒" : "矿脉 + 满级矿机 + 22 晶"}</div>
        <small>结算取两人较高存款，每 500 金攒 1 晶，上限 4。探索带回组件也得矿晶。觉醒后每 3 秒按两人存款的 45% 轰击全场，最高 14000，不扣钱。</small>
        <details><summary>查看全队效果</summary>
          {run.shops.flatMap(t => t.gear).map(k => <small key={k}>{GOODS[k].name} · {GOODS[k].desc}</small>)}
        </details>
      </div>
    </section>
  </dialog>;
}
