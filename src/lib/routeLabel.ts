import type { Route } from "@/types/route";

/**
 * 노선 한 줄에 쓰는 글. 버스 검색, 전체 경유노선, 노선 상세가 같이 쓴다.
 *
 * 예전에는 "기점 → 종점"을 한 줄에 넣어, 이름이 길면 정작 필요한 종점이 잘렸다.
 * 어디로 가는 버스인지가 먼저라 "○○ 방면"을 앞에 세우고 기점은 아랫줄로 내린다.
 */
export function headsignLabel(route: Pick<Route, "end">): string {
  const end = route.end?.trim();
  return end ? `${end} 방면` : "종점 정보 없음";
}

export function originLabel(route: Pick<Route, "start">): string {
  const start = route.start?.trim();
  return start ? `${start} 출발` : "기점 정보 없음";
}

/** 배차간격을 아는지. 전주 노선 462개 중 441개는 값이 없다(2026-12-27 확인). */
export function hasInterval(route: Pick<Route, "interval">): boolean {
  return !!route.interval && route.interval !== "정보 없음";
}

/** "첫차 05:50 · 막차 22:00 · 배차 10분". 모르는 항목은 자리만 차지해서 뺀다. */
export function serviceHoursLabel(
  route: Pick<Route, "firstBus" | "lastBus" | "interval">,
): string {
  const known = (time: string) => !!time && time !== "-";
  return [
    known(route.firstBus) && `첫차 ${route.firstBus}`,
    known(route.lastBus) && `막차 ${route.lastBus}`,
    hasInterval(route) && `배차 ${route.interval}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
