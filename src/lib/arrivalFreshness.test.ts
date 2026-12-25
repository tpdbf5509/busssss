import { describe, it, expect } from "vitest";
import { ARRIVAL_REFRESH_MS, isArrivalStale } from "./arrivalFreshness";

describe("isArrivalStale", () => {
  const now = 1_000_000;

  it("평소 20초 갱신 사이에는 옛 값으로 보지 않는다 (화면이 깜빡이지 않게)", () => {
    expect(isArrivalStale(now, now)).toBe(false);
    expect(isArrivalStale(now - ARRIVAL_REFRESH_MS - 5_000, now)).toBe(false);
  });

  it("앱을 내렸다 다시 열어 갱신이 끊겼으면 옛 값이다", () => {
    expect(isArrivalStale(now - 30_000, now)).toBe(true);
    expect(isArrivalStale(now - 10 * 60_000, now)).toBe(true);
  });

  it("받은 값이 없으면 지울 것이 없다", () => {
    expect(isArrivalStale(null, now)).toBe(false);
  });
});
