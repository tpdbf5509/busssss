import { describe, expect, it } from "vitest";
import { withoutExamples } from "@/lib/exampleFavorites";
import type { Favorite } from "@/types";

const fav = (id: string, refId: string, label: string): Favorite => ({
  id,
  type: "stop_route",
  name: "정류장",
  label,
  refId,
});

describe("withoutExamples", () => {
  it("손대지 않은 예시만 뺀다", () => {
    const mine = fav("1766", "JUB305100650", "100");
    const list = [fav("f1", "s1", "집"), fav("f2", "s8", "회사"), fav("f3", "r1", "출근"), mine];
    expect(withoutExamples(list)).toEqual([mine]);
  });

  it("이름을 바꾼 예시는 사용자가 만진 것이라 둔다", () => {
    expect(withoutExamples([fav("f1", "s1", "우리집")])).toHaveLength(1);
  });
});
