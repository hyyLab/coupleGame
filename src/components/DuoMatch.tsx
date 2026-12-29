import type { RefObject } from "react";
import {
  DOOR_UPGRADE_HP, MAX_BUILDING_LEVEL, buildingStats, buildingUpgradeCost,
  doorBuffText, doorUpgradeCost,
} from "../game/catalog";
import {
  DUO_BEDS, DUO_BUILDINGS, DUO_DAWN, DUO_FINAL_WAVE, DUO_LAYOUT, DUO_ROUTES,
  duoBedIncome, duoFactoryIncome, duoIncome, type DuoKind,
} from "../game/duo";
import type { SceneSelection } from "../game/GameScene";
import type { BuildingKind, ClientAction, GhostPath, PublicMatchState } from "../game/types";
import { DuoPicks, DuoTeam, DuoResults } from "./DuoTeam";

interface Props {
  state: PublicMatchState;
  selfId: string;
  connected: boolean;
  canBuild: boolean;
  mountRef: RefObject<HTMLDivElement | null>;
  selection: SceneSelection | null;
  setPreview: (kind: BuildingKind | null) => void;
  selectCell: (x: number, y: number) => void;
  clear: () => void;
  act: (action: ClientAction) => void;
}

const attacks: Record<GhostPath, string> = {
  brute: "即将重击房门", frost: "即将冻结半数炮塔和激光炮",
  corrosive: "房门即将受到持续腐蚀", shade: "即将突进并召唤分身",
};

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function effect(kind: DuoKind, level: number) {
  if (kind === "generator") return `每人 +${duoFactoryIncome(level)} 金币/秒`;
  const { damage, slow, range, repair } = buildingStats(kind, level);
  if (repair) return `修门 +${repair}/秒${level === 5 ? "，危急时翻倍" : ""}`;
  const base = slow ? `减速 ${Math.round(slow * 100)}%` : `伤害 ${damage}/秒`;
  return `${base} · ${range?.toFixed(1)} 格`;
}

function BuildingPanel({ state, selection, setPreview, canBuild, selfId, clear, act }: Props) {
  const slot = DUO_LAYOUT.slots.findIndex(c => c.x === selection?.x && c.y === selection.y);
  if (slot < 0) return null;
  const { x, y } = DUO_LAYOUT.slots[slot];
  const coins = state.players.find(p => p.id === selfId)?.coins ?? 0;
  const building = state.dorms[0].buildings.find(b => b.x === x && b.y === y);
  const kind = building?.kind as DuoKind | undefined;
  const level = building?.level ?? 0;
  const full = level >= MAX_BUILDING_LEVEL;
  const cost = kind ? buildingUpgradeCost(kind, level) : 0;

  return (
    <div className="context-actions panel" role="region" aria-label="选中目标操作">
      <div className="context-head">
        <div>
          <b>{slot + 1} 号位 · {kind ? `${DUO_BUILDINGS[kind].name} Lv${level}` : "选择建筑"}</b>
          <small>{kind ? DUO_BUILDINGS[kind].desc : "点空位建造，点已有建筑升级"}</small>
        </div>
        <button className="secondary small" onClick={clear}>关闭</button>
      </div>
      <div className="actions context-build">
        {kind ? (
          <>
            <div className="building-stats">
              <span className="stat up">
                <b>{effect(kind, level)}</b>{!full && <em> → {effect(kind, level + 1)}</em>}
              </span>
              {kind !== "repair" && buildingStats(kind, level).perks.map(perk => (
                <span className="perk on" key={perk}>{perk}</span>
              ))}
            </div>
            <button className="upgrade-building" disabled={!canBuild || full || coins < cost}
              onClick={() => act({ type: "upgrade-building", x, y, expectedLevel: level })}>
              {full ? "已满级" : `升级到 Lv${level + 1} · ${cost} 金币`}
            </button>
          </>
        ) : (Object.keys(DUO_BUILDINGS) as DuoKind[]).map(k => {
          const info = DUO_BUILDINGS[k];
          const range = buildingStats(k, 1).range;
          const distant = range !== undefined && Math.hypot(x - DUO_LAYOUT.entry.x, y - DUO_LAYOUT.entry.y) > range;
          return (
            <button key={k} className={`secondary build-option build-option-${k}`}
              disabled={!canBuild || coins < info.cost}
              title={`${info.desc} · ${effect(k, 1)}`}
              onMouseEnter={() => setPreview(k)} onMouseLeave={() => setPreview(null)}
              onFocus={() => setPreview(k)} onBlur={() => setPreview(null)}
              onClick={() => { act({ type: "build", kind: k, x, y }); clear(); }}>
              {info.name} · {info.cost} 金币{distant && "（一级够不到门外）"}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function DuoMatch(props: Props) {
  const { state: s, selfId, mountRef, selection, canBuild, act, selectCell } = props;
  const me = s.players.find(p => p.id === selfId);
  const partner = s.players.find(p => p.id !== selfId);
  const coins = me?.coins ?? 0;
  const dorm = s.dorms[0];
  const { bedLevel, doorLevel } = dorm;
  const bed = DUO_BEDS[bedLevel - 1];
  const nextBed = DUO_BEDS[bedLevel];
  const doorCost = doorUpgradeCost(doorLevel);
  const boss = s.ghosts.find(g => !g.summonKind && g.hp > 0);
  const minions = s.ghosts.filter(g => g.summonKind && g.hp > 0).length;
  const frozen = dorm.buildings.filter(b => (b.frozen ?? 0) > 0).length;
  const ended = s.status === "ended";
  const won = s.endReason === "dawn" || s.endReason === "boss-defeated";
  const endless = s.duo?.endless;
  const wave = endless ? `无尽 · 第 ${s.wave} 波` : `第 ${s.wave} / ${DUO_FINAL_WAVE} 波`;
  const phase = ended ? (won ? "守夜成功" : "宿舍失守")
    : s.interLeft > 0 ? `${s.interLeft} 秒后来袭`
    : boss?.mode === "retreat" ? "猛鬼撤退" : boss?.mode === "heal" ? "猛鬼回血" : "守夜中";

  return (
    <>
      <section className="hud resource-hud">
        <div><small>当前宿舍</small><b>{dorm.name}</b></div>
        <div><small>我的金币</small><b>◈ {coins}</b></div>
        <div><small>每秒收入</small><b>+{!ended && me?.alive && me.inBed ? duoIncome(dorm, s.duo) : 0}</b></div>
        <div><small>搭档金币</small><b>{partner ? `◈ ${partner.coins}` : "空席"}</b></div>
        <div><small>房门 Lv{doorLevel}</small><b>{Math.ceil(dorm.doorHp)}/{dorm.doorMaxHp}</b></div>
        <div><small>{bed.name} Lv{bedLevel}</small><b>{Math.ceil(dorm.bedHp)}/{dorm.bedMaxHp}</b></div>
        <div><small>已建造</small><b>{dorm.buildings.length}/{DUO_LAYOUT.slots.length}</b></div>
        <div><small>{endless || ended ? "守夜时间" : "距离天亮"}</small>
          <b>{clock(endless || ended ? s.elapsed : Math.max(0, DUO_DAWN - s.elapsed))}</b>
        </div>
      </section>

      <section className="game-panel panel game-stage">
        <div className="game-title">
          <div>
            <h2>{wave} · {minions} 只小鬼</h2>
            <span>点编号建造，点建筑升级。两人在 3 秒内先后释放技能可触发合击。</span>
          </div>
          <span className={`tag ${ended ? won ? "won" : "lost" : "playing"}`}>{phase}</span>
        </div>
        {!ended && boss && (boss.chargeLeft ?? 0) > 0 && (
          <div role="alert" className="pick-banner">
            <b>{DUO_ROUTES[boss.path]}蓄力 · {boss.chargeLeft} 秒</b><span>{attacks[boss.path]}</span>
          </div>
        )}
        <div className="canvas" ref={mountRef} />
        {!ended && (
          <div className="stage-hint">
            <span>{boss ? <>{DUO_ROUTES[boss.path]}猛鬼 · <b>{Math.ceil(boss.hp)}/{boss.maxHp}</b></> : "守住双人床"}</span>
            <span>{frozen > 0 ? `${frozen} 座塔被冻结` : (dorm.corrosion ?? 0) > 0
              ? `房门腐蚀 ${dorm.corrosion} 秒` : dorm.doorHp <= 0 ? "房门已破" : "点击编号建造或升级"}</span>
          </div>
        )}
        <div className="players stage-players">
          {s.players.map(p => (
            <span key={p.id} className={!p.alive ? "p-dead" : p.connected ? "p-on" : "p-off"}>
              ● {p.name}{p.id === selfId ? "（你）" : ""} · {p.connected ? "在线" : "掉线"} · {p.alive ? "已上床" : "已倒下"}
            </span>
          ))}
        </div>
        <DuoPicks state={s} />
      </section>

      <aside className="side-column">
        <section className="columns action-columns">
          {ended ? (
            <div className="panel result-banner duo-results">
              <h2>{won ? "守夜成功" : "宿舍失守"}</h2>
              <p>{s.endReason === "dawn" ? "天亮了" : s.endReason === "boss-defeated" ? "击退最终猛鬼"
                : s.endReason === "bed-destroyed" ? "双人床被摧毁" : "守夜人全部倒下"} · 第 {s.wave} 波 · {clock(s.elapsed)}</p>
              <DuoResults state={s} selfId={selfId} />
              <div className="actions">
                {won && <button disabled={!props.connected || !partner?.connected} onClick={() => act({ type: "endless" })}>继续无尽</button>}
                <button className="secondary" disabled={!props.connected || !partner} onClick={() => act({ type: "restart" })}>再来一局</button>
              </div>
              {!partner?.connected && <small>等待搭档回来，或退出房间重新组队。</small>}
            </div>
          ) : <DuoTeam state={s} selfId={selfId} connected={props.connected} act={act} />}
          {!ended && me?.alive && (
            <>
              {selection?.kind === "slot" ? <BuildingPanel {...props} /> : (
                <div className="panel context-actions duo-upgrades">
                  <div className="context-head">
                    <div>
                      <b>{bed.name} · 每人 +{duoBedIncome(bedLevel, s.duo)}/秒</b>
                      <small>{nextBed ? `下一级 · ${nextBed.name} · 每人 +${duoBedIncome(bedLevel + 1, s.duo)}/秒` : "已达到最高等级"}</small>
                    </div>
                  </div>
                  <div className="actions">
                    <button className="upgrade-bed" disabled={!canBuild || !nextBed || coins < bed.cost}
                      onClick={() => act({ type: "upgrade-bed", expectedLevel: bedLevel })}>
                      {nextBed ? `升级床铺 · ${bed.cost} 金币` : "床铺已满级"}
                    </button>
                    <button className="upgrade-door secondary" disabled={!canBuild || dorm.doorHp <= 0 || coins < doorCost}
                      onClick={() => act({ type: "upgrade-door", expectedLevel: doorLevel })}>
                      {dorm.doorHp > 0 ? `升级房门 · ${doorCost} 金币` : "房门已破"}
                    </button>
                  </div>
                  <p className="map-hint">{dorm.doorHp > 0 ? `房门升级后耐久上限 +${DOOR_UPGRADE_HP} 并回满。${doorBuffText(doorLevel)}` : "房门已破，紧急加固可临时保护双人床。"}</p>
                </div>
              )}
              <div className="panel economy-panel duo-slots">
                <h2>建筑位</h2>
                <div className="loot-legend">
                  {DUO_LAYOUT.slots.map(({ x, y }, i) => {
                    const b = dorm.buildings.find(item => item.x === x && item.y === y);
                    const selected = selection?.x === x && selection.y === y;
                    return (
                      <button key={i} className={selected ? "small" : "small secondary"} disabled={!canBuild}
                        aria-pressed={selected} onClick={() => selectCell(x, y)}>
                        {i + 1} · {b ? `${DUO_BUILDINGS[b.kind as DuoKind].name} Lv${b.level}` : "空位"}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </section>
      </aside>

      <details className="panel fold-panel event-panel">
        <summary><span className="fold-title">守夜记录</span></summary>
        <div className="fold-body"><div className="logs">
          {s.log.slice(0, 8).map((line, i) => <p key={i}>{line}</p>)}
        </div></div>
      </details>
    </>
  );
}
