import { useEffect, useRef } from "react";
import { firstStop, routeOptions, sortie } from "../game/sortie";
import { capacity, personalRate } from "../game/coop";
import { cargo, mapFor, tacticsText, type ExploreMap } from "../game/explore";
import type { ClientAction, DuoSeat, PublicMatchState } from "../game/types";

function rewards({ gold, bolt, repair }: ReturnType<ExploreMap["contents"]>) {
  return [gold && gold + "金", bolt && bolt + "电", repair && "修门" + repair].filter(Boolean).join(" ");
}

export function Explore({ state: s, seat, connected, act }: {
  state: PublicMatchState; seat: DuoSeat; connected: boolean; act: (a: ClientAction) => void;
}) {
  const e = s.duo!.night!.explore!;
  const { adjacent, FINDS, HOME, LOCKERS, routes } = mapFor(e);
  const r = e.out[seat]!;
  const other = e.out[seat ? 0 : 1];
  const moving = !!r.carry?.burst;
  const disabled = !connected || !!r.downUntil || moving;
  const go = (cell: number) => act({ type: "explore-move", cell, wide: !!e.p10 });
  const distance = routes(r.cell);
  const locker = LOCKERS.reduce((a,b) => distance[a] <= distance[b] ? a : b);
  const near = other?.downUntil && adjacent(r.cell, other.cell);
  const c = s.duo!.night!.coop;
  const hideIn = c?.event?.kind === "red" ? c.event.at + 12 - s.elapsed : 0;
  const first = firstStop(e, seat);
  const loaded = !!r.bag.length || !!r.treasure;
  const lesson = e.p10 && !(e.p10.delivered & (1 << seat));
  const step = !r.returnTrip && r.target !== HOME && lesson && !other && !r.downUntil && !r.hidden && !r.carry && e.chase === undefined && !c?.inspection && !(hideIn > 0 && hideIn <= 5)
    ? loaded ? "② 点回宿舍领物资" : first !== undefined ? "① 点" + FINDS[first].name + "取件" : undefined
    : undefined;
  const status = !r.downUntil && c?.inspection?.caught ? "宿管追击 · 快回家" : !r.downUntil && c?.inspection ? "查寝 · 快回床" : hideIn > 0 && hideIn <= 5 && !r.downUntil
    ? r.hidden ? "躲好，保持 " + hideIn + "s" : "捉迷藏鬼！" + hideIn + "s 躲柜" : other?.carry ? "搭档背你 · 余 " + (r.downUntil! - s.elapsed) + "s" : r.downUntil ? "倒地 · " + (r.downUntil - s.elapsed) + "s 后丢包回床"
    : r.carry ? (moving ? "冲刺中" : "背人减速") + " · 余 " + (other!.downUntil! - s.elapsed) + "s" : r.hidden ? "柜内 · 点格出柜"
    : e.chase === seat ? "追你了！快躲柜" : e.chase !== undefined ? "正在追搭档" :
      c?.hands ? "牵手同行" : r.returnTrip ? "自动取件 · 可改道" : r.target === HOME ? "正在回宿舍" : step ?? (loaded && e.p10 ? "回床结算 · 组件升奇物" : c?.chest === "locked" ? "分踩双板开金箱" : c?.chest === "open" ? "中路金箱已开" : "点格移动 · 回家入账");
  const cache = s.duo!.run?.cache;
  const field = !!s.duo!.run?.expedition;
  const bag = cargo(e,r.bag,s.dorms[0].doorMaxHp,field);
  const routesList = field ? routeOptions(s,seat) : undefined;
  bag.gold += r.treasure ?? 0;
  return <section className="duo-build explore-panel" aria-label="探索与逃生">
    <div className="pack" role="status">
      <strong data-danger={e.chase === seat || !!r.downUntil}>{status}</strong>
      <b title={rewards(bag)}>背包 {r.bag.length}/{capacity(s.duo!.night!, seat)} · {bag.parts ? "组件 +" + bag.parts : rewards(bag) || "空"}</b>
    </div>
    <div className="explore-sites">
      {FINDS.map((f,i) => <button className="secondary" key={f.at} data-site={i} disabled={disabled}
        data-guide={!!step && !loaded && first === i} aria-pressed={r.target === f.at} onClick={() => go(f.at)}>
        {cache?.site === i && "★"}{f.name}<small>{e.taken & (1 << i) ? "已取" : routesList ? routesList[i].tactics ? tacticsText(routesList[i].tactics).replace("门床减伤 ","减伤") :
          i === 2 ? "+12 电" : "修门"+routesList[i].repair : cache?.site === i ? "宝藏 +" + cache.gold : rewards(f)}</small>
        {e.p10 && <small className="parts">{e.taken & (1 << i) ? "空箱" : routesList ? routesList[i].gold+"金 "+f.parts+"件" : "组件 +" + f.parts}</small>}
      </button>)}
    </div>
    <div className="explore-escape">
      <button className="secondary hide" disabled={disabled || !!r.carry || r.hidden || !!((c?.inspection?.caught ?? 0) & (1 << seat))}
        onClick={() => go(locker)}>{r.hidden ? "已躲好" : "躲近柜"}</button>
      {r.carry ? <button className="sprint" disabled={disabled || r.carry.burst !== undefined}
        onClick={() => act({ type: "sprint" })}>{r.carry.burst === undefined ? "冲刺回家 ×1" : "冲刺已用"}</button> :
        <button className="carry" disabled={disabled || !other?.downUntil}
          onClick={() => near ? act({ type: "carry" }) : go(other!.cell)}>
          {other?.downUntil && !near ? "去找搭档" : "背起搭档"}
        </button>}
      <button className="go-home" data-guide={!!step && loaded} disabled={disabled} onClick={() => go(HOME)}>回宿舍</button>
    </div>
  </section>;
}

type TripProps = {
  state:PublicMatchState; seat:DuoSeat; act:(a:ClientAction)=>void; close:()=>void; connected:boolean;
};

export function Routes({state:s,seat,act,close,connected}:TripProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const node = dialog.current!;
    node.showModal();
    return ()=>node.close();
  },[]);
  const tip = sortie(s,seat), d = s.dorms[0], duo = s.duo!, run = duo.run!, trips = run.expedition!;
  const rate = personalRate(d,duo,seat,true)-personalRate(d,duo,seat,false);
  const options = routeOptions(s,seat);
  const target = s.interLeft ? (run.last?.wave ?? 0) + 1 : s.wave + 1;
  return <dialog className="night-dialog routes" ref={dialog} onCancel={close} aria-labelledby="routes-title"
    onClick={e=>{ if (e.target===e.currentTarget) close(); }}>
    <section>
      <div className="duo-line">
        <h2 id="routes-title">探索路线</h2>
        <button className="secondary dismiss" onClick={close}>关闭</button>
      </div>
      <b data-safe={tip.safe}>{tip.text} · {s.interLeft ? "第 "+target+" 波还有 "+s.interLeft+" 秒" : "第 "+s.wave+" 波战斗中"}</b>
      <small>离床少约 {Number(rate.toFixed(1))} 金/秒，矿机照常。进出门 3 秒门伤 +50%。</small>
      <div className="routes-list">
        {[3,2,0,1].map(site=>{
          const o = options[site];
          return <button key={site} className="secondary" data-route={site} disabled={!connected || o.taken}
            onClick={()=>{act({type:"leave-bed",site});close();}}>
            <b>{o.star && "★ "}{o.name} · {o.taken ? "已取" : "约 "+o.seconds+" 秒"}</b>
            {!o.taken && <>
              <small data-late={o.near}>{o.near ? "巡逻鬼在沿途附近" : site<2 ? "北侧远途" : "南侧近途"}</small>
              <span>{o.tactics ? tacticsText(o.tactics) : site===3 ? "修门最多 "+o.repair : "共享电 +"+o.bolt}</span>
              <small>{o.gold}金{site!==2 && !!o.bolt && " "+o.bolt+"电"} · {o.parts}组件 +{o.parts}晶</small>
              <small data-late={o.late}>{o.tactics ? (o.wave > 8 && !duo.endless ? "无尽 " : "第 ")+o.wave+" 波"+(o.late ? " · 赶不上本次" :
                trips.queued & o.tactics ? " · 已备妥" : "生效") : o.late ? "可能赶不上开波" : "回床即用"}</small>
            </>}
          </button>;
        })}
      </div>
      <small>点地点自动取件往返，改道即取消，回床才入账。时间为估算，遇鬼或搭档抢开可能错过。北侧增益各持续一波，同类不叠加。</small>
      <TripStatus state={s} seat={seat} />
    </section>
  </dialog>;
}

export function TripStatus({state:s,seat,recent=false}:{state:PublicMatchState;seat:DuoSeat;recent?:boolean}) {
  const trips = s.duo!.run?.expedition;
  if (!trips) return null;
  const receipt = trips.receipts[seat];
  if (recent && (!receipt || s.elapsed-receipt.at >= 7)) return null;
  return <div className={recent ? "trip-cue" : "trip-history"} role="status">
    {receipt && <>
      <b>{recent ? "带回" : "上次带回"} {receipt.gold} 金 · {receipt.bolt} 电 · 实修 {receipt.fixed}</b>
      {receipt.parts>0 && <div>组件 +{receipt.parts} 可升奇物 · 矿晶 +{receipt.parts}</div>}
      {!!(receipt.tactics || receipt.parcels) && <div>第 {receipt.wave} 波 · {tacticsText(receipt.tactics)}
        {!!receipt.parcels && " 灯笼储盾 +"+receipt.parcels*10+"%"}</div>}
    </>}
    {!recent && !!trips.active && <div>本波生效 · {tacticsText(trips.active)}</div>}
    {!recent && !!trips.queued && <div>下次开波 · {tacticsText(trips.queued)}</div>}
  </div>;
}
