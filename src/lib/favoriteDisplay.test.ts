import { describe, expect, it } from "vitest";
import {
  favoriteArsId,
  favoriteSubtitle,
  favoriteTitle,
  hasCustomLabel,
  normalizeFavorite,
  withNickname,
} from "@/lib/favoriteDisplay";
import type { Favorite } from "@/types";
import type { Route } from "@/types/route";

const route = { id: "R5", number: "5", end: "송천동" } as Route;

const stopRoute = (nickname?: string): Favorite => ({
  id: "s",
  type: "stop_route",
  name: "시청",
  label: "5",
  ...(nickname ? { nickname } : {}),
  refId: "s",
  stopName: "시청",
  routeNumber: "5",
});
const routeFav = (nickname?: string): Favorite => ({
  id: "r",
  type: "route",
  name: "5번",
  label: "5",
  refId: "R5",
  ...(nickname ? { nickname } : {}),
});
const station = (label: string, nickname?: string): Favorite => ({
  id: "t",
  type: "station",
  name: "전북대 정문",
  label,
  refId: "JUB1",
  ...(nickname ? { nickname } : {}),
});

describe("favoriteDisplay — 7-5 행 이름과 방향", () => {
  it("stop_route 기본값: 정류장 이름 / 종점 방면", () => {
    expect(hasCustomLabel(stopRoute())).toBe(false);
    expect(favoriteTitle(stopRoute(), "시청")).toBe("시청");
    expect(favoriteSubtitle(stopRoute(), route)).toBe("송천동 방면");
  });

  it("stop_route에 사용자가 이름을 붙이면 그 이름", () => {
    expect(favoriteTitle(stopRoute("집"), "시청")).toBe("집");
    // 가려진 정류장 이름은 둘째 줄에 남는다.
    expect(favoriteSubtitle(stopRoute("집"), route)).toBe("시청 · 송천동 방면");
  });

  it("route 기본값: N번 / 종점 방면", () => {
    expect(favoriteTitle(routeFav(), "5")).toBe("5번");
    expect(favoriteSubtitle(routeFav(), route)).toBe("송천동 방면");
  });

  it("route에 사용자가 이름을 붙이면 그 이름", () => {
    expect(favoriteTitle(routeFav("출근"), "5")).toBe("출근");
  });

  it("station 기본값: 정류장 이름 / 정류장 번호(모르면 '정류장')", () => {
    expect(favoriteTitle(station("30512"))).toBe("전북대 정문");
    expect(favoriteSubtitle(station("30512"))).toBe("정류장번호 30512");
    expect(favoriteSubtitle(station("정류장"))).toBe("정류장");
  });

  it("station에 사용자가 이름을 붙이면 이름 / 실제 정류장 이름", () => {
    expect(favoriteTitle(station("30512", "집"))).toBe("집");
    expect(favoriteSubtitle(station("30512", "집"))).toBe("전북대 정문");
    // 이름을 붙여도 번호는 그대로다(예전에는 "정류장번호 집"이 나왔다).
    expect(favoriteArsId(station("30512", "집"))).toBe("30512");
  });

  it("노선을 아직 못 찾았으면 둘째 줄은 비운다 (줄 높이는 화면에서 유지)", () => {
    expect(favoriteSubtitle(stopRoute(), undefined)).toBe("");
  });
});

describe("normalizeFavorite — 이름이 번호를 덮어쓰던 예전 저장값", () => {
  it("이름은 nickname으로, 노선 번호는 label로 되돌린다", () => {
    expect(normalizeFavorite({ ...stopRoute(), label: "집" })).toMatchObject({
      label: "5",
      nickname: "집",
    });
    expect(normalizeFavorite({ ...routeFav(), label: "출근" })).toMatchObject({
      label: "5",
      nickname: "출근",
    });
  });

  it("덮어써진 정류장 번호는 알 수 없어 '정류장'으로 둔다", () => {
    expect(normalizeFavorite(station("집"))).toMatchObject({ label: "정류장", nickname: "집" });
  });

  it("이름을 바꾸지 않은 것과 이미 맞춘 것은 그대로다", () => {
    for (const fav of [stopRoute(), routeFav(), station("30512"), station("정류장"), stopRoute("집")]) {
      expect(normalizeFavorite(fav)).toBe(fav);
    }
  });
});

describe("withNickname", () => {
  it("이름을 붙인다", () => {
    expect(withNickname(stopRoute(), " 집 ").nickname).toBe("집");
  });

  it("비우거나 원래 이름을 넣으면 붙인 이름이 지워진다", () => {
    expect("nickname" in withNickname(stopRoute("집"), "")).toBe(false);
    expect("nickname" in withNickname(stopRoute("집"), "시청")).toBe(false);
  });
});
