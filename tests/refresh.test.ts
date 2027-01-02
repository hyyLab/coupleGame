import { expect, it, vi } from "vitest";
import { PaintClock, frameLimit, paintRate, refreshRate } from "../src/game/refresh";

it("本标签页可限 60 帧，未设置或禁用存储不改变其他页面", () => {
  const getItem = vi.fn().mockReturnValueOnce("60").mockReturnValueOnce(null).mockImplementation(() => { throw Error(); });
  vi.stubGlobal("sessionStorage", {getItem});
  try {
    expect(frameLimit()).toBe(60);
    expect(getItem).toHaveBeenCalledWith("couplegame.frameLimit");
    expect(frameLimit()).toBe(0);
    expect(frameLimit()).toBe(0);
  } finally { vi.unstubAllGlobals(); }
});

it.each([48, 60, 75, 90, 100, 120, 144, 165, 240])("rAF %i Hz，启动抖动后实绘遵守每秒预算", hz => {
  const dt = 1000 / hz;
  const sampled = refreshRate([350, 24, 50, 0, ...Array.from({length:32}, (_, i) => i % 2 ? dt : dt + .01)]);
  expect(sampled).toBe(Math.min(120, hz));
  const clock = new PaintClock();
  const frames = Array.from({length:hz * 10}, (_,i) => i * dt).filter(t => clock.ready(t, sampled));
  expect(frames.length).toBeCloseTo(10 * sampled, -1);
  expect(clock.ready(50000, sampled)).toBe(true);
  expect(clock.ready(50001, sampled)).toBe(false);
});

it("普通手机 60、低配和空场 30、减少动态 12，样本不足回退 60", () => {
  expect(refreshRate([1, 50, 999])).toBe(60);
  expect(paintRate(120,false,false,false,false)).toBe(120);
  expect(paintRate(120,true,false,false,false)).toBe(60);
  expect(paintRate(120,true,true,false,false)).toBe(30);
  expect(paintRate(120,false,false,false,true)).toBe(30);
  expect(paintRate(120,true,true,true,true)).toBe(12);
});
