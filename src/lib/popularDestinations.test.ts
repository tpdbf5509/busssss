import { describe, expect, it } from "vitest";
import { destinationGroup, POPULAR_DESTINATIONS } from "@/lib/popularDestinations";
import type { Station } from "@/types/route";

const st = (id: string, name: string): Station => ({ id, name, arsId: "", lat: null, lng: null });
const find = (label: string) => POPULAR_DESTINATIONS.find((d) => d.label === label)!;

describe("인기 목적지", () => {
  it("검색어가 모든 정류장 이름에 들어 있다 (검색 한 번으로 다 나와야 한다)", () => {
    for (const d of POPULAR_DESTINATIONS) {
      for (const stop of d.stops) expect(stop).toContain(d.query);
    }
  });

  it("목적지에 해당하는 정류장만 묶고 이름은 알약 이름을 쓴다", () => {
    const group = destinationGroup(find("전주한옥마을"), [
      st("1", "전동성당.한옥마을"),
      st("2", "전동성당.한옥마을"),
      st("3", "오목대.한옥마을"),
    ]);
    expect(group?.name).toBe("전주한옥마을");
    expect(group?.stations.map((s) => s.id)).toEqual(["1", "2"]);
  });

  it("맞는 정류장이 없으면 null", () => {
    expect(destinationGroup(find("전주역"), [st("1", "전주박물관전주역사박물관")])).toBeNull();
  });
});
