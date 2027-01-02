import { accounts, activeAccount, meta, selectAccount, type Account } from "../meta/accounts";
import { Pixel } from "./MoonRoom";
import { MetaEntry } from "./MetaEntry"; // P9-C
import { useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { invitationLink, invitationRoom } from "../game/session";
import type { PublicMatchState } from "../game/types";

export type EntryAction = "create" | "join" | "match";

interface EntranceProps {
  busy: boolean;
  error: string;
  queueUntil: number | null;
  cancel: () => void;
  enter: (action: EntryAction, name: string, code: string) => void;
}

function Waiting({ until, cancel }: { until: number; cancel: () => void }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="queue-panel">
      <h2>{until ? "正在寻找真人搭档" : "正在连接匹配队列"}</h2>
      <p>{until ? "还将等待 " + Math.max(0, Math.ceil((until - now) / 1000)) + " 秒" : "请稍候"} · 匹配成功后自动开局</p>
      <button className="secondary" onClick={cancel}>取消匹配</button>
    </div>
  );
}

export function Entrance({ busy, error, queueUntil, cancel, enter }: EntranceProps) {
  const [account, setAccount] = useState(activeAccount);
  const [name, setName] = useState(meta.name);
  function switchTo(id: Account) {
    if (account === id) return;
    void accounts[account].rename(name);
    selectAccount(id);
    setAccount(id);
    setName(accounts[id].name());
  }
  const [code, setCode] = useState(invitationRoom);
  const [mode, setMode] = useState<"home" | "invite" | "manual">(code ? "invite" : "home");
  const go = (action: EntryAction) => {
    void meta.rename(name);
    enter(action, name.trim() || "玩家", code.trim().toUpperCase());
  };
  return (
    <section className="connect panel connect-card entry-options">
      {queueUntil !== null ? <Waiting until={queueUntil} cancel={cancel} /> : (
        <>
          {mode === "invite" && <h2>搭档邀请你加入房间 #{code}</h2>}
          <div className="local-accounts" role="group" aria-label="本地账号">
            {(["A","B"] as const).map(id => <button key={id} className="secondary" disabled={busy}
              aria-pressed={account === id} onClick={() => switchTo(id)}>本地账号 {id}</button>)}
          </div>
          <label>
            玩家昵称
            <input disabled={busy} value={name} maxLength={12} onChange={e => setName(e.target.value)} />
          </label>
          {mode === "home" ? (
            <div className="entry-buttons" role="group" aria-label="选择进入方式">
              <button data-entry="invite" disabled={busy} onClick={() => go("create")}>
                <Pixel name="invite" />
                <span>邀请搭档一起玩</span><small>创建房间 · 分享二维码</small>
              </button>
              <button data-entry="match" disabled={busy} className="secondary" onClick={() => go("match")}>
                <Pixel name="match" />
                <span>快速匹配</span><small>寻找在线真人搭档</small>
              </button>
              {/* P9-C · 首页宿舍入口 */}
              <MetaEntry key={account} busy={busy} />
              <button data-entry="code" disabled={busy} className="entry-link" onClick={() => setMode("manual")}>
                <Pixel name="code" />
                <span>输入房间号</span><small>已有邀请 · 5 位房号</small>
              </button>
            </div>
          ) : (
            <form className="entry-buttons" onSubmit={e => { e.preventDefault(); go("join"); }}>
              {mode === "manual" && (
                <label>房间号
                  <input required autoFocus disabled={busy} autoCapitalize="characters" spellCheck={false} pattern="[A-Z0-9]{5}" title="请输入 5 位字母或数字" value={code} maxLength={5} placeholder="输入 5 位房间号"
                    onChange={e => setCode(e.target.value.trim().toUpperCase())} />
                </label>
              )}
              <button type="submit" disabled={busy || code.length !== 5}>一起守夜</button>
              <button type="button" className="entry-link" disabled={busy} onClick={() => {
                history.replaceState(null, "", location.pathname);
                setCode("");
                setMode("home");
              }}>返回首页</button>
            </form>
          )}
        </>
      )}
      {error && <p role="alert" className="error">{error}</p>}
    </section>
  );
}

function Invite({ room }: { room: string }) {
  const link = invitationLink(room);
  const input = useRef<HTMLInputElement>(null);
  const [hint, setHint] = useState("");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setHint("链接已复制");
    } catch {
      input.current?.select();
      setHint("链接已选中，请手动复制");
    }
  }
  async function share() {
    try {
      await navigator.share({ title: "双人躺平 · 猛鬼进化", text: "来和我一起守夜吧！", url: link });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) setHint("分享失败，请复制链接");
    }
  }
  return (
    <div className="invite-share">
      <QRCodeSVG value={link} level="M" size={168} marginSize={4} aria-label="邀请二维码" />
      <div>
        <h3>发给搭档，或让对方扫码加入</h3>
        <input aria-label="邀请链接" ref={input} readOnly value={link} onFocus={e => e.target.select()} />
        <div className="invite-actions">
          <button onClick={copy}>复制链接</button>
          {typeof navigator.share === "function" && <button className="secondary" onClick={share}>系统分享</button>}
          <span role="status">{hint}</span>
        </div>
        <small>{local ? "本机地址只适用于这台设备。跨设备扫码请使用双方均可访问的网址。" : "也可让搭档输入房间号 " + room + " 加入。"}</small>
      </div>
    </div>
  );
}

export function Lobby({ state, selfId, proceed }: {
  state: PublicMatchState;
  selfId: string;
  proceed: () => void;
}) {
  const humans = state.players.filter(p => !p.isAI);
  const online = humans.filter(p => p.connected).length;
  const title = state.countdown ? "搭档已就位" : online === 2 ? "继续守夜" :
    humans.length === 2 ? "等待搭档重连" : state.matched ? "等待匹配搭档进入" : "等待搭档加入";
  return (
    <>
      <div className="game-title lobby-title">
        <div>
          <h2>{title} <mark>#{state.roomId}</mark></h2>
          <span>{state.duo
            ? "两人到齐后倒计时 3 秒。走到盲盒前开装备，抽一间房一起住。"
            : <>第 {state.wave} 关 · 两人到齐后倒计时 3 秒。开局后有 30 秒走进宿舍，到床边点击「上床休息」。</>}
          </span>
        </div>
        <span className="tag lobby">在线 {online}/2</span>
      </div>
      <div className="players">
        {humans.map(p => (
          <span key={p.id} className={p.connected ? "p-on" : "p-off"}>
            ● {p.name}{p.id === selfId ? "（你）" : ""} · {p.connected ? "在线" : "掉线，席位保留 60 秒"}
          </span>
        ))}
      </div>
      {state.countdown > 0 ? (
        <div className="countdown" role="status">即将开始 <strong>{state.countdown}</strong></div>
      ) : online === 2 ? (
        <button onClick={proceed}>一起守夜{!state.duo && ` · 第 ${state.wave} 关`}</button>
      ) : humans.length === 2 ? (
        <p>倒计时已取消，搭档回来后会重新开始。</p>
      ) : state.matched ? (
        <p>如果搭档已离开，请退出房间后重新匹配。</p>
      ) : <Invite room={state.roomId} />}
    </>
  );
}
