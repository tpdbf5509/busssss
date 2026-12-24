import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MOTION_MS, easeMove, nextCompact, scrollDuration, type CompactState } from "./motion";

describe("scrollDuration", () => {
  it("지침서 표의 구간을 따른다", () => {
    expect(scrollDuration(100)).toBe(150);
    expect(scrollDuration(101)).toBe(220);
    expect(scrollDuration(300)).toBe(220);
    expect(scrollDuration(600)).toBe(320);
    expect(scrollDuration(1000)).toBe(450);
    expect(scrollDuration(1999)).toBe(600);
    expect(scrollDuration(2000)).toBe(750);
    expect(scrollDuration(3000)).toBe(825);
    expect(scrollDuration(50_000)).toBe(900);
  });
  it("위로 가는 거리도 같다", () => {
    expect(scrollDuration(-450)).toBe(320);
  });
});

describe("easeMove", () => {
  it("0에서 1까지 커지기만 한다", () => {
    expect(easeMove(0)).toBe(0);
    expect(easeMove(1)).toBe(1);
    let prev = 0;
    for (let t = 0.05; t < 1; t += 0.05) {
      const v = easeMove(t);
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
  });
  it("가운데에서 가장 빠르다", () => {
    const step = (t: number) => easeMove(t + 0.1) - easeMove(t);
    expect(step(0.3)).toBeGreaterThan(step(0));
    expect(step(0.3)).toBeGreaterThan(step(0.9));
  });
});

describe("nextCompact", () => {
  const run = (tops: number[], max = 1000, from: CompactState = { compact: false, anchor: 0 }) =>
    tops.reduce((s, top) => nextCompact(s, top, max), from);

  it("내리면 접고 올리면 펼친다", () => {
    expect(run([10, 30, 60]).compact).toBe(true);
    expect(run([10, 30, 60, 200, 190]).compact).toBe(true);
    expect(run([10, 30, 60, 200, 185]).compact).toBe(false);
  });
  it("맨 위에서는 늘 펼친다", () => {
    expect(run([200, 20]).compact).toBe(false);
    expect(run([200, -30]).compact).toBe(false);
  });
  it("맨 아래에서 튕겨도 펼치지 않는다", () => {
    expect(run([500, 1000, 1040, 1000]).compact).toBe(true);
  });
  it("조금씩 떨리는 것은 무시한다", () => {
    expect(run([500, 495, 500, 495, 500]).compact).toBe(true);
  });
});

it("MOTION_MS는 motion.css의 변수와 같다", () => {
  const css = readFileSync("src/styles/motion.css", "utf8");
  for (const [name, ms] of Object.entries(MOTION_MS)) {
    expect(css).toContain(`--motion-${name}: ${ms}ms;`);
  }
});
