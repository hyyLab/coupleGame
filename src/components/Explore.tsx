import { firstStop } from "../game/sortie";
import { capacity } from "../game/coop";
import { mapFor, type ExploreMap } from "../game/explore";
import type { ClientAction, DuoSeat, PublicMatchState } from "../game/types";

function rewards({ gold, bolt, repair }: ReturnType<ExploreMap["contents"]>) {
  return [gold && gold + "金", bolt && bolt + "电", repair && "修门" + repair].filter(Boolean).join(" ");
}

export function Explore({ state: s, seat, connected, act }: {
  state: PublicMatchState; seat: DuoSeat; connected: boolean; act: (a: ClientAction) => void;
}) {
  const e = s.duo!.night!.explore!;
  const { adjacent, contents, FINDS, HOME, LOCKERS, routes } = mapFor(e);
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
  const step = lesson && !other && !r.downUntil && !r.hidden && !r.carry && e.chase === undefined && !c?.inspection && !(hideIn > 0 && hideIn <= 5)
    ? loaded ? "② 点回宿舍领物资" : first !== undefined ? "① 点" + FINDS[first].name + "取件" : undefined
    : undefined;
  const status = !r.downUntil && c?.inspection?.caught ? "宿管追击 · 快回家" : !r.downUntil && c?.inspection ? "查寝 · 快回床" : hideIn > 0 && hideIn <= 5 && !r.downUntil
    ? r.hidden ? "躲好，保持 " + hideIn + "s" : "捉迷藏鬼！" + hideIn + "s 躲柜" : other?.carry ? "搭档背你 · 余 " + (r.downUntil! - s.elapsed) + "s" : r.downUntil ? "倒地 · " + (r.downUntil - s.elapsed) + "s 后丢包回床"
    : r.carry ? (moving ? "冲刺中" : "背人减速") + " · 余 " + (other!.downUntil! - s.elapsed) + "s" : r.hidden ? "柜内 · 点格出柜"
    : e.chase === seat ? "追你了！快躲柜" : e.chase !== undefined ? "正在追搭档" :
      c?.hands ? "牵手同行" : step ?? (loaded && e.p10 ? "回床结算 · 组件升奇物" : c?.chest === "locked" ? "分踩双板开金箱" : c?.chest === "open" ? "中路金箱已开" : "点格移动 · 回家入账");
  const cache = s.duo!.run?.cache;
  const bag = contents(r.bag);
  bag.gold += r.treasure ?? 0;
  return <section className="duo-build explore-panel" aria-label="探索与逃生">
    <div className="pack" role="status">
      <strong data-danger={e.chase === seat || !!r.downUntil}>{status}</strong>
      <b title={rewards(bag)}>背包 {r.bag.length}/{capacity(s.duo!.night!, seat)} · {bag.parts ? "组件 +" + bag.parts : rewards(bag) || "空"}</b>
    </div>
    <div className="explore-sites">
      {FINDS.map((f,i) => <button className="secondary" key={f.at} data-site={i} disabled={disabled}
        data-guide={!!step && !loaded && first === i} aria-pressed={r.target === f.at} onClick={() => go(f.at)}>
        {cache?.site === i && "★"}{f.name}<small>{e.taken & (1 << i) ? "已取" : cache?.site === i ? "宝藏 +" + cache.gold : rewards(f)}</small>
        {e.p10 && <small className="parts">{e.taken & (1 << i) ? "空箱" : "组件 +" + f.parts}</small>}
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
