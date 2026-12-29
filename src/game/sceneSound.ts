// Effects only. Use the running Phaser mixer so global mute and focus changes apply too.
import type Phaser from "phaser";

type Cue = "reward" | "pickup" | "mirror" | "coin" | "build" | "door" | "shot" | "laser" | "ghost" | "charge" | "cast" | "combo" | "revive";
type Setting = "sound" | "motion" | "vibration";

const pref = "coupleGame.scene.";
function read(key: Setting, fallback: boolean) {
  try {
    const value = localStorage.getItem(pref + key);
    return value === null ? fallback : value === "on";
  } catch { return fallback; }
}

export class SceneSound {
  private readonly media = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly enabled = {
    sound: read("sound", true), motion: read("motion", true), vibration: read("vibration", false),
  };
  private last = new Map<Cue, number>();
  private bus?: GainNode;
  private noise?: AudioBuffer;
  private vibrating = false;

  constructor(private readonly mixer: Phaser.Sound.BaseSoundManager) {
    this.media.addEventListener("change", this.onPreference);
    document.addEventListener("visibilitychange", this.onPreference);
    this.mixer.on("mute", this.onPreference);
    window.addEventListener("storage", this.onStorage);
    // Phaser owns and unlocks the context. Never create audio prior to a gesture.
    window.addEventListener("pointerdown", this.unlock, { passive: true });
    window.addEventListener("keydown", this.unlock);
  }

  get reducedBySystem() { return this.media.matches; }
  get reduced() { return this.reducedBySystem || !this.enabled.motion; }

  active(key: Setting) {
    if (key === "motion") return !this.reduced;
    if (key === "vibration") return this.enabled.vibration && !this.reduced;
    return this.enabled.sound && !this.mixer.mute;
  }

  toggle(key: Setting) {
    this.enabled[key] = !this.enabled[key];
    try { localStorage.setItem(pref + key, this.enabled[key] ? "on" : "off"); } catch { /* private window */ }
    this.onPreference();
    if (key === "sound" && this.active(key)) {
      this.last.delete("coin");
      this.unlock();
      this.play("coin");
    }
    if (key === "vibration" && this.active(key)) this.buzz(18);
  }

  private get audio() {
    if ("context" in this.mixer && "masterMuteNode" in this.mixer) {
      return this.mixer as Phaser.Sound.WebAudioSoundManager;
    }
  }

  private unlock = () => {
    const ctx = this.audio?.context;
    if (this.active("sound") && ctx?.state === "suspended") void ctx.resume().catch(() => {});
  };

  private onStorage = (event: StorageEvent) => {
    for (const key of ["motion", "vibration", "sound"] as const) {
      if (event.key === pref + key) this.enabled[key] = read(key, key !== "vibration");
    }
    this.onPreference();
  };

  private onPreference = () => {
    if (!this.active("sound") || document.hidden) {
      this.bus?.disconnect();
      this.bus = undefined;
    }
    if (this.vibrating && (!this.active("vibration") || document.hidden)) this.buzz(0);
  };

  private buzz(length: number) {
    if (typeof navigator.vibrate === "function") {
      navigator.vibrate(length);
      this.vibrating = length > 0;
    }
  }

  destroy() {
    this.media.removeEventListener("change", this.onPreference);
    document.removeEventListener("visibilitychange", this.onPreference);
    window.removeEventListener("storage", this.onStorage);
    window.removeEventListener("pointerdown", this.unlock);
    window.removeEventListener("keydown", this.unlock);
    this.mixer.off("mute", this.onPreference);
    this.bus?.disconnect();
    if (this.vibrating) this.buzz(0);
  }

  play(cue: Cue, level = 1) {
    if (document.hidden) return;
    const now = performance.now();
    // A volley of eight towers is one transient, even across multiple snapshots.
    const gap = cue === "coin" ? 780 : cue === "shot" || cue === "laser" ? 95 : 180;
    if (now - (this.last.get(cue) ?? -Infinity) < gap) return;
    this.last.set(cue, now);
    if (this.active("vibration") && (cue === "combo" || cue === "door")) this.buzz(cue === "combo" ? 32 : 14);
    const audio = this.audio;
    if (!this.active("sound") || !audio || audio.context.state !== "running") return;
    const ctx = audio.context;
    if (!this.bus) {
      this.bus = ctx.createGain();
      this.bus.gain.value = 0.46;
      this.bus.connect(audio.masterMuteNode);
    }
    const bus = this.bus;
    const start = ctx.currentTime;
    function envelope(node: AudioScheduledSourceNode, t: number, duration: number, volume: number) {
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(volume, t + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      node.connect(gain).connect(bus);
      node.onended = () => { node.disconnect(); gain.disconnect(); };
      node.start(t);
      node.stop(t + duration);
    }
    function sweep(type: OscillatorType, from: number, to: number, duration: number, volume: number, delay = 0) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(from, start + delay);
      osc.frequency.exponentialRampToValueAtTime(to, start + delay + duration);
      envelope(osc, start + delay, duration, volume);
    }
    const burst = (duration: number, volume: number) => {
      if (!this.noise) {
        this.noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.32), ctx.sampleRate);
        const data = this.noise.getChannelData(0);
        let sample = 0;
        for (let i = 0; i < data.length; i++) data[i] = sample = 0.66 * sample + 0.34 * (Math.random() * 2 - 1);
      }
      const noise = ctx.createBufferSource();
      noise.buffer = this.noise;
      envelope(noise, start, duration, volume);
    };
    const size = Math.min(5, level);
    switch (cue) {
      case "pickup":
        sweep("triangle", 480, 1660, 0.14, 0.12);
        break;
      case "reward":
        burst(0.08, 0.14);
        sweep("triangle", 290, 1780, 0.23, 0.18);
        sweep("sine", 1220, 2100, 0.26, 0.07, 0.14);
        break;
      case "mirror":
        sweep("sine", 1560, 320, 0.38, 0.16);
        sweep("triangle", 280, 1700, 0.46, 0.14, 0.1);
        break;
      case "coin":
        sweep("sine", 1310, 1740, 0.09, 0.064);
        sweep("sine", 2130, 2170, 0.12, 0.032, 0.033);
        break;
      case "build":
      case "revive":
        sweep("triangle", 330, 810 + size * 100, 0.26, 0.18);
        sweep("sine", 740, cue === "revive" ? 1850 : 1320, 0.39, 0.11, 0.095);
        break;
      case "door":
        burst(0.16, 0.32);
        sweep("triangle", 144, 49, 0.23, 0.35);
        sweep("sine", 236, 109, 0.11, 0.16, 0.04);
        break;
      case "shot":
        burst(0.085, 0.24);
        sweep("square", 310 - size * 22, 55, 0.105, 0.085);
        break;
      case "laser":
        sweep("triangle", 1380 + size * 100, 105, 0.21, 0.13);
        break;
      case "ghost":
        sweep("sine", 392, 122, 0.55, 0.17);
        sweep("triangle", 408, 136, 0.51, 0.11, 0.04);
        break;
      case "charge":
        sweep("triangle", 95, 615, 0.72, 0.22);
        sweep("sine", 115, 630, 0.65, 0.15, 0.07);
        break;
      case "cast":
      case "combo":
        burst(0.29, 0.39);
        sweep("triangle", 252, 42, 0.45, 0.33);
        sweep("sine", 490, cue === "combo" ? 1680 : 110, 0.56, 0.19, 0.09);
        if (cue === "combo") sweep("sine", 1150, 2310, 0.39, 0.08, 0.18);
    }
  }
}
