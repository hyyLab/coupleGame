import { memo } from "react";
import { DUO_BOONS, DUO_SIGNALS, DUO_SKILLS, SKILL_CD } from "../game/duo";
import type { ClientAction, DuoSeat, DuoSignal, PublicMatchState } from "../game/types";
import "./duo-team.css";

interface View {
  state: PublicMatchState;
  selfId: string;
}

interface Controls extends View {
  connected: boolean;
  act: (action: ClientAction) => void;
}

const seats: DuoSeat[] = [0, 1];
const signals = Object.keys(DUO_SIGNALS) as DuoSignal[];

export function DuoPicks({ state }: { state: PublicMatchState }) {
  const { picks } = state.duo!.team;
  if (!picks.length) return null;
  return (
    <div className="history-picks" aria-label="全队强化" aria-live="polite">
      {picks.map(p => (
        <span key={p.wave} title={DUO_BOONS[p.boon].desc}>
          第 {p.wave} 波 · {p.name}{p.auto ? "（自动）" : ""} · <b>{DUO_BOONS[p.boon].name}</b> · {DUO_BOONS[p.boon].desc}
        </span>
      ))}
    </div>
  );
}

export function DuoResults({ state, selfId }: View) {
  const { stats } = state.duo!.team;
  return (
    <table className="duo-contribution">
      <caption>双人贡献</caption>
      <thead><tr>
        <th scope="col">守夜人</th>
        {seats.map(seat => {
          const p = state.players.find(player => player.duoSeat === seat);
          return <th key={seat} scope="col">{p?.name ?? "已离开"}{p?.id === selfId && "（你）"}</th>;
        })}
      </tr></thead>
      <tbody>
        {([["income", "经济收入"], ["damage", "造成伤害"], ["repair", "修复耐久"], ["revives", "救援次数"]] as const)
          .map(([key, label]) => (
            <tr key={key}>
              <th scope="row">{label}</th>
              {seats.map(seat => <td key={seat}>{stats[seat][key].toLocaleString("zh-CN")}</td>)}
            </tr>
          ))}
      </tbody>
    </table>
  );
}

export function DuoCrisis({ state: s, selfId, connected, act }: Controls) {
  const me = s.players.find(p => p.id === selfId);
  const partner = s.players.find(p => p.id !== selfId);
  const t = s.duo!.team;
  const seconds = Math.max(0, t.crisisUntil - s.elapsed);
  const canRescue = me?.alive && partner && !partner.alive && t.revives > 0;
  return (
    <div className="duo-crisis" role="alert">
      <div>
        <b>{seconds ? `破门 · 床减伤 75% · ${seconds} 秒` : "房门已破，守住双人床"}</b>
        {!me?.alive && <span>你已倒下，仍能放技能</span>}
      </div>
      {canRescue && <button className="duo-revive" disabled={!connected} onClick={() => act({ type: "revive" })}>
        救援搭档 · 护床 5 秒
      </button>}
    </div>
  );
}

export function DuoBoons({ state: s, selfId, connected, act }: Controls) {
  const seat = s.players.find(p => p.id === selfId)?.duoSeat;
  const offer = s.duo!.team.offer;
  if (!offer) return null;
  return (
    <section className="duo-boons" aria-label="免费三选一">
      <div className="duo-line" role="status">
        <strong>免费三选一 · {offer.seat === seat ? "轮到你" : "搭档选择中"}</strong>
        <span>{Math.max(0, offer.until - s.elapsed)} 秒后自动选首项</span>
      </div>
      <div className="duo-choices">
        {offer.choices.map(boon => (
          <button key={boon} className="secondary duo-boon-choice" disabled={!connected || offer.seat !== seat}
            onClick={() => act({ type: "pick-boon", wave: offer.wave, boon })}>
            <b>{DUO_BOONS[boon].name}</b>
            <span>{DUO_BOONS[boon].desc}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function DuoTeam({ state: s, selfId, connected, act }: Controls) {
  const me = s.players.find(p => p.id === selfId);
  const partner = s.players.find(p => p.id !== selfId);
  const seat = me?.duoSeat ?? 0;
  const other = seat === 0 ? 1 : 0;
  const t = s.duo!.team;
  const now = s.elapsed;
  const left = (until: number) => Math.max(0, until - now);
  const mine = t.skills[seat];
  const theirs = t.skills[other];
  const cd = left(t.readyAt[mine]);
  const partnerCd = left(t.readyAt[theirs]);
  const windowLeft = !left(t.comboReadyAt) && t.lastCast?.seat === other && t.lastCast.skill !== mine
    ? left(t.lastCast.at + 3) : 0;
  const linked = windowLeft > 0 && !cd;
  const swap = t.swap && left(t.swap.until) ? t.swap : undefined;
  const signal = t.signal && left(t.signal.until) ? t.signal : undefined;
  const comboWait = left(t.comboReadyAt);
  const invite = signal?.seat === other && signal.kind === "combo" && !comboWait;
  const result = t.comboAt !== undefined && now - t.comboAt < 3;
  const broken = s.dorms[0].doorHp <= 0;
  const ready = connected && me?.duoSeat !== undefined;
  const skillLabel = cd ? `冷却 ${cd} 秒` : linked ? "立即合击" : invite ? "搭档邀你联动" : "点击释放";
  const swapLabel = t.swapped ? "本局已交换" : swap
    ? `${swap.seat === seat ? "等待同意" : "同意交换"} · ${left(swap.until)} 秒`
    : "交换技能";

  return (
    <section className="duo-team" aria-label="双人协作">
      <div className="duo-line duo-team-head">
        <strong className={result || linked ? "is-linked" : ""} role="status">
          {result ? <span className="duo-combo-hit">双人合击已触发</span>
            : comboWait ? `合击冷却 · ${comboWait} 秒`
            : linked ? `搭档已施法 · 还剩 ${windowLeft} 秒` : "3 秒内接力合击"}
        </strong>
        <span>剩余救援 {t.revives} 次</span>
      </div>
      <div className="duo-skill-row">
        <button className={`duo-skill is-${mine}${!cd && (linked || invite) ? " is-linked" : ""}`}
          disabled={!ready || cd > 0} title={DUO_SKILLS[mine].desc} onClick={() => act({ type: "skill", skill: mine })}>
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
            {mine === "guard"
              ? <path d="M12 2 3 6v5q0 7 9 11 9-4 9-11V6Z M8 12h8m-4-4v8" />
              : <path d="M14 2 4 14h7l-1 8 10-13h-7Z" />}
          </svg>
          <span>{DUO_SKILLS[mine].name}<small>{skillLabel}</small></span>
          {cd > 0 && <i style={{ width: `${100 * (1 - cd / SKILL_CD)}%` }} />}
        </button>
        <button className={`secondary duo-swap${swap?.seat === other ? " is-linked" : ""}`}
          disabled={!ready || !partner?.connected || t.swapped || swap?.seat === seat}
          title={`${DUO_SKILLS[theirs].desc}。双方同意后交换，每局一次，冷却随技能保留。`}
          onClick={() => act({ type: "swap-skill" })}>
          {swapLabel}
          <small>搭档 · {DUO_SKILLS[theirs].name}{partnerCd > 0 && ` ${partnerCd}秒`}</small>
        </button>
      </div>
      <div className="duo-skill-note">
        {left(t.guardUntil) > 0 && !broken && <b>房门免伤 {left(t.guardUntil)} 秒</b>}
        {left(t.bedShieldUntil) > 0 && <b>护床 {left(t.bedShieldUntil)} 秒</b>}
        {left(t.rapidUntil) > 0 && <b>攻速翻倍 {left(t.rapidUntil)} 秒</b>}
        {!left(t.guardUntil) && !left(t.bedShieldUntil) && !left(t.rapidUntil) &&
          (mine === "guard" && broken ? "紧急加固保护双人床 5 秒" : DUO_SKILLS[mine].desc)}
      </div>
      <SignalButtons disabled={!ready || left(t.signalReadyAt[seat]) > 0} act={act} />
      <div className="duo-news" role="status">
        {signal && <strong className="duo-signal-note">{signal.seat === seat ? "我" : "搭档"} · {DUO_SIGNALS[signal.kind]}</strong>}
        {t.bedUp && left(t.bedUp.until) > 0 &&
          <strong className="duo-bed-up">{t.bedUp.seat === seat ? "我" : "搭档"}升级了床 · 每人 +{t.bedUp.from} → +{t.bedUp.to}/秒</strong>}
      </div>
    </section>
  );
}

const SignalButtons = memo(function SignalButtons({ disabled, act }: { disabled: boolean; act: Controls["act"] }) {
  return (
    <div className="duo-signals" role="group" aria-label="发送信号">
      {signals.map(kind => (
        <button key={kind} className={`secondary duo-signal-${kind}`}
          disabled={disabled}
          onClick={() => act({ type: "signal", kind })}>{DUO_SIGNALS[kind]}</button>
      ))}
    </div>
  );
});
