import { describe, expect, it } from "vitest";
import { markSchedule } from "@/lib/scheduleGrid";

const at = (h: number, m: number) => new Date(2026, 11, 27, h, m);

describe("markSchedule", () => {
  it("지난 시각을 가리고, 다음은 가장 가까운 하나만", () => {
    const cells = markSchedule(["06:00", "10:00", "10:10", "10:20"], at(10, 1));
    expect(cells.map((c) => c.isPast)).toEqual([true, true, false, false]);
    expect(cells.map((c) => c.isNext)).toEqual([false, false, true, false]);
  });

  it("막차가 지났으면 다음이 없다", () => {
    expect(markSchedule(["06:00", "22:00"], at(23, 0)).some((c) => c.isNext)).toBe(false);
  });

  it("자정을 넘긴 막차는 밤에도 아직 안 온 버스다", () => {
    const cells = markSchedule(["06:00", "23:40", "00:20"], at(23, 50));
    expect(cells.map((c) => c.isPast)).toEqual([true, true, false]);
    expect(cells[2].isNext).toBe(true);
  });

  it("0시 10분에 열어도 낮 시각을 남은 것으로 보지 않는다", () => {
    const cells = markSchedule(["06:00", "23:40", "00:20"], at(0, 10));
    expect(cells.map((c) => c.isNext)).toEqual([false, false, true]);
  });
});
