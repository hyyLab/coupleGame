import { useEffect, useRef } from "react";
import { ADVANCED_CHANCE, BOXES, fixtureAt, occupied, supplySpace, RELIC_KEYS, RELIC_MAX, RELICS, mineRate, MIRROR_CD, duoFloor, roomPlan, NEIGHBORS, DUO_BUILDINGS, boltRate, MIRRORS, MIRROR_DURATION, MODS, PICK_LIMIT, ROOMS, type DuoKind } from "../game/duo";
import { paintFixture } from "../game/nightArt";
import type { Building, Fixture, DuoNight, ClientAction, NightRoom, PublicMatchState } from "../game/types";
import { JOBS, price } from "../game/coop";
import { Pixel } from "./MoonRoom";
import "./night.css";

interface Play {
  state: PublicMatchState;
  selfId: string;
  connected: boolean;
  act: (action: ClientAction) => void;
}
function seatOf(s: PublicMatchState, id: string) {
  return s.duo!.night!.seats[s.players.find(p => p.id === id)!.duoSeat!];
}

function RelicIcon({ item, night:n }: { item:Fixture; night:DuoNight }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const rank = (item === "mirror" ? n.mirror : n.explore?.p10?.levels[item]) || 1;
  useEffect(() => {
    const c = ref.current!.getContext("2d")!;
    c.clearRect(0,0,40,40);
    paintFixture(c, item, rank);
  }, [item, rank]);
  return <canvas className="relic-icon" width={40} height={40} ref={ref} aria-hidden="true" />;
}

function fixtureName(n: DuoNight, item: Fixture) {
  return item === "mirror" ? MIRRORS[n.mirror || 1] : RELICS[item].name;
}

export function FixturePanel({ state:s, item, slot, selfId, act, connected, close, inspect }: Play & {
  item:Fixture; slot:number; close:()=>void; inspect:()=>void;
}) {
  const n = s.duo!.night!, kit = n.explore!.p10!;
  const me = s.players.find(p=>p.id === selfId)!;
  const disabled = !connected || !me.alive || !me.inBed;
  const level = item === "mirror" ? (n.mirror > 1 ? 2 : 1) : kit.levels[item];
  const cd = n.readyAt - s.elapsed;
  const attack = s.ghosts.some(g=>g.mode === "attack" && g.hp > 0);
  return <section className="duo-build duo-inspect fixture-panel" aria-label="场地奇物">
    <div className="duo-line">
      <RelicIcon item={item} night={n} />
      <strong>{slot+1} 号 · {fixtureName(n,item)} Lv{level}</strong>
      <button className="secondary" onClick={inspect}>详情</button>
      <button className="secondary back-to-room" onClick={close}>返回</button>
    </div>
    {item === "mirror" ? <>
      <div className="duo-stats"><b>全场灼烧 {MIRROR_DURATION[n.mirror]} 秒 · 每秒 3% 最大生命 +{n.mirror === 3 ? 24 : 6}</b>
        <small>冷却 {MIRROR_CD} 秒 · {n.mirror === 1 ? "进化后持续 7 或 8 秒" : "已进化"} · 在床每秒 +3 金</small>
      </div>
      <div className="duo-upgrades">
        <button disabled={disabled || cd > 0 || !attack} onClick={()=>act({type:"mirror"})}>
          {cd > 0 ? "冷却 "+cd+"s" : attack ? "启动" : "等待敌人来袭"}</button>
        <button className="secondary" onClick={inspect}>{n.mirror===1 ? "进化 · 120金 + 10电" : "查看共享效果"}</button>
      </div>
    </> : <>
      <div className="duo-stats"><b>{RELICS[item].effect(level)}</b>
        {level < RELIC_MAX && <em> → {RELICS[item].effect(level+1)}</em>}
        <small>全队自动生效 · 共享组件 {kit.parts}</small>
      </div>
      <button className="upgrade-relic" disabled={disabled || level >= RELIC_MAX || kit.parts < level}
        onClick={()=>act({type:"upgrade-relic",relic:item,expectedLevel:level})}>
        {level >= RELIC_MAX ? "已满级" : "升级 · "+level+" 组件"}</button>
    </>}
  </section>;
}

export function Hall({ state: s, selfId, connected, act }: Play) {
  const seat = seatOf(s, selfId);
  return <div className="hall-floor">
    <div className="hall-banner"><Pixel name="moon" /> 深夜走廊 <Pixel name="moon" /></div>
    <div className="hall-loot">
      {s.groundLoot.map(l => <button className={"hall-item " + l.kind} key={l.id} data-amount={l.amount}
        disabled={!connected || !!l.claimedBy || seat.pickups >= PICK_LIMIT || seat.side !== undefined}
        onClick={() => act({ type: "pickup-loot", lootId: l.id })}>
        {l.claimedBy ? <span className="looter">
          <svg aria-hidden="true" viewBox="0 0 20 19" shapeRendering="crispEdges">
            <path fill="#201831" d="M2 0h4v2h8V0h4v5h2v9h-3v5H3v-5H0V5h2z" />
            <path fill={l.claimedBy === selfId ? "#fd879c" : "#77e6d1"} d="M3 2h2v2h10V2h2v4h1v7h-3v4H5v-4H2V6h1z" />
            <path fill="#ffe6b7" d="M4 7h12v6H4z" />
            <path fill="#321f37" d="M6 9h2v2H6zm6 0h2v2h-2z" />
          </svg>{l.claimedBy === selfId ? "我" : "搭档"}</span> : <>
          {l.kind === "coins" ? <Pixel name="coin" /> : <span className="spark">ϟ</span>}
          <b>+{l.amount} {l.kind === "coins" ? "金" : "电"}</b>
        </>}
      </button>)}
    </div>
  </div>;
}

export function Rooms({ state: s, selfId, connected, act, chooseJob }: Play & { chooseJob: () => void }) {
  const n = s.duo!.night!;
  const seat = seatOf(s, selfId);
  if (n.blind) {
    const room = n.room && roomPlan(n);
    return <aside className="duo-dock hall-rooms blind-rooms">
      {(["nook", "loft"] as const).map((key, i) => {
        const chosen = n.gate === key && room;
        return <section className="duo-build suite" key={key} data-closed={!!room && !chosen}>
          <strong>{chosen ? chosen.name + " · " + chosen.cells.length + " 格" : "神秘门 " + (i ? "Ⅱ" : "Ⅰ")}</strong>
          <small>{chosen ? roomBonus(chosen) : "小房有加成 · 大房多空位"}</small>
          <button className={"check-in enter-" + key} disabled={!connected || !!n.room}
            onClick={() => act({ type: "check-in", room: key })}>
            {chosen ? "一起入住中…" : room ? "已关闭" : "抽房间 " + (i ? "Ⅱ" : "Ⅰ")}
          </button>
        </section>;
      })}
      {n.coop ? <button className="hall-odds coop-job" onClick={chooseJob}>
        选职业 · {JOBS[n.coop.jobs[s.players.find(p => p.id === selfId)!.duoSeat!]][0]} ▾　每人一盒 · {ADVANCED_CHANCE * 100}% 高级
      </button> : <small className="hall-odds">每人可开一盒 · {ADVANCED_CHANCE * 100}% 高级装备 · 任一人抽房即可同住</small>}
    </aside>;
  }
  return <aside className="duo-dock hall-rooms">
    {(Object.keys(ROOMS) as NightRoom[]).map(key => {
      const room = roomPlan(n, key);
      const closed = n.room && n.room !== key;
      return <section className={"duo-build suite " + key} key={key} data-closed={!!closed}>
        <div className="duo-line">
          <strong>{room.name}</strong>
          <b>{room.shield ? "厚门 +250" : "宽敞大房"}</b>
        </div>
        <div className="room-plan" aria-hidden="true">
          {Array.from({ length: room.width * 2 + 1 }, (_, i) =>
            i === room.width ? <Pixel key={i} name="bed" /> : <i key={i} />)}
        </div>
        <small>{room.cells.length} 格空地 · 可建 {room.limit} 座 {closed && !n.widths ? " · 搭档已选另一个房间" : ""}</small>
        {n.widths ? <button className={"check-in enter-" + key} disabled={!connected || !!n.room}
          onClick={() => act({ type: "check-in", room: key })}>
          {closed ? "已关闭" : n.room ? "一起进房中…" : "一起住" + room.name}
        </button> : <div className="duo-upgrades">
          {([0, 1] as const).map(side => {
            const taken = !closed && n.seats.some(t => t.side === side);
            return <button key={side} className={"check-in " + key + "-" + side}
              disabled={!connected || !seat.pickups || !!closed || seat.side !== undefined || taken}
              onClick={() => act({ type: "check-in", room: key, side })}>
              {side ? "右床" : "左床"} · {taken ? (seat.side === side ? "我" : "搭档") : closed ? "关闭" : "入住"}
            </button>;
          })}
        </div>}
      </section>;
    })}
  </aside>;
}

function roomBonus(room: ReturnType<typeof roomPlan>) {
  return room.shield ? "门 +" + room.shield + (room.income ? " · 每人 +" + room.income + " 金/秒" : "") : "可建 " + room.limit + " 座 · 无加成";
}

export function priceText({ cost, bolt }: { cost: number; bolt: number }) {
  return [cost && cost + " 金", bolt && bolt + " 电"].filter(Boolean).join(" + ");
}

export function NightActions({ state: s, selfId, open, inspect, market, connected, act }: Play & { open: () => void; inspect: () => void; market: () => void }) {
  const n = s.duo!.night!;
  const d = s.dorms[0];
  const { boxes, nextBoxAt } = seatOf(s, selfId);
  const rest = (nextBoxAt ?? 0) - s.elapsed;
  const box = !s.duo!.run && price(BOXES[boxes % BOXES.length], n, s.players.find(p => p.id === selfId)!.duoSeat!, "box");
  const cd = n.readyAt - s.elapsed;
  const active = n.treeUntil - s.elapsed;
  const bolt = boltRate(d, s.duo);
  const kit = n.explore?.p10;
  return <div className="night-tools">
    {!box ? <button className="secondary open-market" onClick={market} aria-haspopup="dialog">月下集市
      <small>{s.interLeft ? "新货已到" : "刷新 / 锁货"}</small>
    </button> : n.blind ? <div className="supply-hint">
      <b>{rest > 0 ? "补货 " + rest + "s" : "点门右盲盒"}</b>
      <small>{d.buildings.length >= roomPlan(n).limit ? "房间已满" : priceText(box)}</small>
    </div> : <button className="legacy-box" disabled={!connected || rest > 0 ||
      (s.players.find(p => p.id === selfId)?.coins ?? 0) < box.cost || d.lightning < box.bolt}
      title={box.desc} onClick={() => act({ type: "night-box", expected: boxes })}>
      {rest > 0 ? "补货 " + rest + "s" : box.name}<small>{priceText(box)}</small>
    </button>}
    <button className="secondary night-mirror" aria-haspopup="dialog" onClick={inspect}>
      {kit ? "奇物 · " + kit.parts + " 组件" : MIRRORS[n.mirror || 1]}
      <small>{kit && RELIC_KEYS.some(key => kit.levels[key] && kit.levels[key] < RELIC_MAX && kit.parts >= kit.levels[key])
        ? "可升级 ↑" : kit && !n.mirror ? RELIC_KEYS.some(key => kit.levels[key]) ? "第 3 盒送铃" : "首盒出奇物" : !n.mirror ? "第 3 盒保底" : active > 0 ? "开花 " + active + "s" : cd > 0 ? "冷却 " + cd + "s" : "说明与使用"}</small>
    </button>
    <button className="secondary night-layout" onClick={open}>
      地板 · {occupied(d,n)}/{roomPlan(n).limit}
      <small>{d.name}</small>
    </button>
    <div className="night-power">
      <b>{d.lightning} 电</b>
      <small>{bolt ? "+" + bolt + " 电/秒" : "建游戏机产电"}</small>
    </div>
  </div>;
}

export function NightDialog({ state: s, selfId, connected, act, supply, close }: Play & {
  supply: boolean; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const n = s.duo!.night!;
  const d = s.dorms[0];
  const me = s.players.find(p => p.id === selfId)!;
  const coins = me.coins ?? 0;
  const { boxes, nextBoxAt } = seatOf(s, selfId);
  const rest = (nextBoxAt ?? 0) - s.elapsed;
  const index = n.fixtures ? boxes : boxes % BOXES.length;
  const box = index < BOXES.length ? price(BOXES[index], n, me.duoSeat!, "box") : undefined;
  const used = occupied(d,n), limit = roomPlan(n).limit;
  const needed = supplySpace(n, n.seats[me.duoSeat!]);
  const cd = n.readyAt - s.elapsed;
  const active = n.treeUntil - s.elapsed;
  const attack = s.ghosts.some(g => g.mode === "attack" && g.hp > 0);
  const rank = n.mirror || 1;
  const kit = n.explore?.p10;
  const unavailable = !connected || !me.alive || !me.inBed;
  const reason = !box ? "本局已开完 4/4" : n.blind && limit-used < needed ? "空格不足" : rest > 0 ? "补货 " + rest + "s"
    : coins < box.cost ? "金币不足" : d.lightning < box.bolt ? "闪电不足" : "";
  const send = (action: ClientAction) => { act(action); close(); };
  return <dialog ref={dialog} className="night-dialog" aria-labelledby="item-title" onCancel={close}
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <section>
      <div className="duo-line">
        <h2 id="item-title">{supply ? box ? "补给盲盒 · " + (index + 1) + " / 4" : "补给盲盒" :
          <><RelicIcon item="mirror" night={n} /> {MIRRORS[rank]}{n.mirror > 0 && (n.mirror === 1 ? " Lv1" : " Lv2")}</>}</h2>
        <button className="secondary dismiss" onClick={close}>关闭</button>
      </div>
      {supply && !box ? <div className="supply-done">
        <p>本局已开完 4/4</p>
        <small>上次获得 · {seatOf(s,selfId).prize}</small>
        <p>搭档已开 {n.seats[me.duoSeat ? 0 : 1].boxes}/4。继续无尽保留次数，重新开局恢复。</p>
      </div> : supply && box ? <>
        {n.fixtures && <p className="relic-hint">每人每局 4 盒 · 本盒需要 {needed} 个空格，剩 {limit-used} 格。{needed > limit-used && "请先出售自己的建筑。"}</p>}
        <p>连发炮塔和矿石机各 50%，自动放到最近的门前空位或后排。占一格，可搬迁。</p>
        <p>{index === 3 ? n.fixtures ? "最后一盒，额外改造全队火力。" : "额外改造全队火力。改造集齐后获得 15 秒速射。" : !n.mirror && index === 2 ?
          "本盒额外赠送绯枝铃。" : !n.mirror ? "前两盒各有 10% 机会额外获得绯枝铃，第三盒保底。" : n.fixtures ? "全队已有绯枝铃，不再重复占格。" : "每人独立开盒。每四盒补货 20 秒。"}</p>
        {kit && <p className="relic-hint">第 1、3 盒另送一件未获得的奇物，集齐换 5 电。探索带回组件可升级。{n.fixtures && "新奇物和铃各占一格，升级和进化都在原地。"}</p>}
        <small>我的金币 {coins} · 共享闪电 {d.lightning} · {used}/{limit} 格</small>
        <button className="open-supply" disabled={unavailable || !!reason}
          onClick={() => send({ type: "night-box", expected: boxes })}>{reason || "开启"} · {priceText(box)}</button>
      </> : <>
        <p>{n.fixtures?.mirror !== undefined && "地板 "+(n.fixtures.mirror+1)+" 号 · "}{n.mirror ? "全队共享" : "尚未获得 · 第三盒保底"}。启动后梅树开花 {MIRROR_DURATION[rank]} 秒，每秒灼烧所有进攻中的鬼，造成各自最大生命 3% 加 {rank === 3 ? 24 : 6} 点伤害。</p>
        <p>每位在床的生还者每秒多得 3 金。全队冷却 {MIRROR_CD} 秒，进化不重置冷却。</p>
        {rank === 1 && <p>可进化一次。65% 获得流萤花冠（7 秒），35% 获得焰蕊星灯（8 秒，每秒附加伤害提高到 24 点）。</p>}
        {n.mirror > 0 && <button className="use-mirror" disabled={unavailable || cd > 0 || !attack}
          onClick={() => send({ type: "mirror" })}>{cd > 0 ? "冷却 " + cd + "s" : attack ? "启动" + MIRRORS[rank] : "等待敌人来袭"}</button>}
        {n.mirror === 1 && <button className="secondary night-evolve"
          disabled={unavailable || active > 0 || coins < 120 || d.lightning < 10}
          onClick={() => send({ type: "evolve-mirror" })}>{active > 0 ? "开花结束后可进化" : "进化 · 120 金 + 10 电"}</button>}
        {kit && <div className="relic-list">
          <b>共享奇物 · 自动生效　组件 {kit.parts}</b>
          <small>{n.fixtures ? "每人" : "每轮"}第 1、3 盒随机送一件，优先未获得的。下床点房间取物资，回床带回 1–2 个组件。</small>
          {RELIC_KEYS.map(key => {
            const lv = kit.levels[key], info = RELICS[key];
            const full = lv >= RELIC_MAX;
            return <div key={key} className="relic-row">
              <RelicIcon item={key} night={n} />
              <div><b>{info.name} {lv ? "Lv" + lv : "· 未获得"}</b>
                <small>{n.fixtures?.[key] !== undefined && (n.fixtures[key]+1)+" 号 · "}{info.effect(lv || 1)}{lv > 0 && !full && " → " + info.effect(lv + 1)}</small>
              </div>
              <button className="secondary" data-relic={key}
                disabled={!lv || unavailable || full || kit.parts < lv}
                onClick={() => act({ type: "upgrade-relic", relic:key, expectedLevel:lv })}>
                {!lv ? "等开盒" : full ? "已满级" : "升级 · " + lv + " 组件"}
              </button>
            </div>;
          })}
        </div>}
      </>}
    </section>
  </dialog>;
}

export function FloorGrid({ state: s, moving, close, choose }: {
  state: PublicMatchState;
  moving?: Building;
  close: () => void;
  choose: (x: number, y: number) => void;
}) {
  const n = s.duo!.night!, room = roomPlan(n);
  const w = room.width;
  return <section className="floor-picker">
    <div className="duo-line"><b>{moving ? "搬到空格" : room.name + " · 上方是门"}</b>
      <button className="secondary" onClick={close}>取消</button></div>
    <div className="floor-grid" style={{ gridTemplateColumns: "repeat(" + (w * 2) + ",1fr)" }}>
      {duoFloor(s.duo).map(({ x, y }, i) => {
        const b = s.dorms[0].buildings.find(t => t.x === x && t.y === y);
        const item = fixtureAt(n,i);
        if (item) return <button key={i} className="fixture-cell" disabled={!!moving}
          data-cell={i+1} data-fixture={item} aria-label={(i+1)+" 号 · "+fixtureName(n,item)}
          style={{ gridRow:y-15,gridColumn:x-32+w+(x<32 ? 1 : 0) }} onClick={()=>choose(x,y)}>
          <RelicIcon item={item} night={n} /><small>{fixtureName(n,item)}</small></button>;
        return <button key={i} className={b ? "filled" : "secondary"} disabled={!!b && !!moving}
          data-cell={i + 1} style={{ gridRow: y - 15, gridColumn: x - 32 + w + (x < 32 ? 1 : 0) }}
          onClick={() => choose(x, y)}>{b ? DUO_BUILDINGS[b.kind as DuoKind].name : "+" + (i + 1)}
          {b && <small>Lv{b.level}</small>}</button>;
      })}
      <div className="floor-bed" style={{ gridColumn: w + " / span 2", gridRow: "3 / span 2" }}><Pixel name="bed" /></div>
    </div>
  </section>;
}

export function NightRecord({ state: s, selfId }: Play) {
  const n = s.duo!.night!;
  return <div className="night-record">
    <b>室友小栗 · AI 补刀伤害 {n.helperDamage} · 修门 {n.helperRepair}</b>
    <p>每 6 秒，门低于 60% 时修 12，否则只打受伤的小鬼。补刀赏金照发。</p>
    {n.neighbors?.map((room, i) => <div key={i}>
      <b>{NEIGHBORS[i].name} · {NEIGHBORS[i].pair}（AI）</b>
      <p>{!room.hp ? "失守" : s.wave > 3 ? "休息" : "同床守夜"} · 门 {room.hp}/{NEIGHBORS[i].hp} · 小炮 {room.towers}/2 · 分担 {room.blocked} · 伤害 {room.damage}</p>
    </div>)}
    {n.widths && <p>前三波邻居会建小炮，分担部分小鬼攻击。拖动画面可看两翼和邻居，点「看床」回到床边。</p>}
    {n.blind && n.room && <p>{s.dorms[0].name} · {roomPlan(n).cells.length} 格 · {roomBonus(roomPlan(n))}</p>}
    <b>{n.fixtures ? "全队加成 · 雪糕与改造" : "共享装备 · 无需放置"}</b>
    <p>{!n.blind && <>游戏机 +{n.gear.console} 电/秒 · 矿石 +{n.gear.ore} 金/秒 · </>}雪糕减速 {n.gear.ice}%</p>
    <p>炮塔和激光改造 · {n.mods.map(m => MODS[m]).join(" / ") || "待开启"}</p>
    <p>我的上次开奖 · {seatOf(s, selfId).prize ?? "尚未开盒"}</p>
    {n.blind ? <>
      <p>点「看门」后点门右侧的宝箱。每盒必得连发炮塔或矿石机，各 50%。{n.fixtures ? (seatOf(s,selfId).boxes >= BOXES.length ? "本局已开完 4/4。" : "每人每局 4 盒，已开 "+seatOf(s,selfId).boxes+"/4。") : "每人四盒循环，20 秒补货。"}前两盒各有 10% 机会另得绯枝铃，第三盒保底，第四盒另送改造。</p>
      {n.explore?.p10 && <>
        <p>矿石机直接给存活玩家各 +{mineRate(s.dorms[0], s.duo)} 金/秒。离床和漏水照常产金。</p>
        <p>{n.fixtures ? "每人" : "每轮"}第 1、3 盒额外等概率开出未获得的织梦针、蓄电瓶或萤火镜，集齐换 5 电。点「奇物」查看和升级。</p>
        <p>首趟建议点医务室 → 回宿舍 → 奇物。南侧每箱 1 组件，北侧每箱 2 组件，第 3、5 波补齐。被追点躲近柜，查寝要回床。</p>
      </>}
      <p>门、床和一般建筑升到 Lv4 起加收闪电。矿石机只用电升级，游戏机只用金升级。</p>
    </> : <p>每人四盒循环，整轮开完等 20 秒补货。前两盒有 10% 机会出绯枝铃，其余装备高低各半，重复换 8 电。第三盒随机道具，补齐绯枝铃。第四盒随机改炮，全部改满后开出 15 秒速射。</p>}
    <p>绯枝铃每秒伤害 3% 最大生命，开花时每人 +3 金/秒，冷却 35 秒。可进化一次，65% 流萤花冠，35% 焰蕊星灯。</p>
  </div>;
}
