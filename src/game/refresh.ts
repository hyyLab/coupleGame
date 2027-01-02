// 仅当前标签页选择限帧。0 保留 Phaser 默认循环和原有自适应绘制。
export function frameLimit() {
  try {
    return sessionStorage.getItem("couplegame.frameLimit") === "60" ? 60 : 0;
  } catch { return 0; }
}

// 采样原始 rAF 时戳，避开游戏引擎的平滑 delta。中位数排除加载贴图和切后台的长间隔。
export function refreshRate(intervals: number[]) {
  const valid = intervals.filter(gap => gap > 0 && gap < 100).sort((a,b) => a-b);
  return valid.length < 12 ? 60 : Math.min(120, Math.round(1000 / valid[valid.length >> 1]));
}

export function paintRate(hz: number, mobile: boolean, low: boolean, reduced: boolean, idle: boolean) {
  return reduced ? 12 : low || idle ? 30 : mobile ? 60 : hz;
}

// 保留小数余量，避免 144Hz 简单隔一帧掉到 72Hz。长停顿后只画当前帧。
export class PaintClock {
  private due = 0;
  private hz = 0;
  ready(now: number, hz: number) {
    const period = 1000 / hz;
    if (hz !== this.hz || now - this.due >= period) {
      this.hz = hz;
      this.due = now;
    }
    if (now + .5 < this.due) return false;
    this.due += period;
    return true;
  }
}
