import { describe, expect, it } from "vitest";
import { hasInterval, headsignLabel, originLabel, serviceHoursLabel } from "@/lib/routeLabel";

describe("routeLabel", () => {
  it("방면과 기점", () => {
    expect(headsignLabel({ end: "평화동종점" })).toBe("평화동종점 방면");
    expect(originLabel({ start: "전주대" })).toBe("전주대 출발");
    expect(headsignLabel({ end: "" })).toBe("종점 정보 없음");
  });

  it("모르는 운행 정보는 빼고 적는다", () => {
    expect(serviceHoursLabel({ firstBus: "05:50", lastBus: "22:00", interval: "정보 없음" })).toBe(
      "첫차 05:50 · 막차 22:00",
    );
    expect(serviceHoursLabel({ firstBus: "-", lastBus: "-", interval: "10분" })).toBe("배차 10분");
    expect(hasInterval({ interval: "정보 없음" })).toBe(false);
  });
});
