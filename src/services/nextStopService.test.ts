import { beforeEach, describe, expect, it, vi } from "vitest";

const getRoutePassesForNodes = vi.fn();
const getFollowingStops = vi.fn();

vi.mock("@/api/jeonju", () => ({
  getRoutePassesForNodes: (...args: unknown[]) => getRoutePassesForNodes(...args),
  getFollowingStops: (...args: unknown[]) => getFollowingStops(...args),
  searchStationsCache: vi.fn(),
}));

const { clearNextStopCache, fetchNextStopNames } = await import("@/services/nextStopService");

beforeEach(() => {
  vi.resetAllMocks();
  clearNextStopCache();
});

describe("fetchNextStopNames", () => {
  it("순번에 구멍이 있어도 바로 다음 정류장을 고르고, 여러 노선이면 많은 쪽을 쓴다", async () => {
    getRoutePassesForNodes.mockResolvedValue([
      { routeId: "R1", nodeId: "1", order: 3 },
      { routeId: "R2", nodeId: "1", order: 8 },
      { routeId: "R3", nodeId: "1", order: 1 },
    ]);
    getFollowingStops.mockResolvedValue([
      { routeId: "R1", order: 6, name: "먼 곳" },
      { routeId: "R1", order: 5, name: "시청" },
      { routeId: "R2", order: 9, name: "시청" },
      { routeId: "R3", order: 2, name: "다른 곳" },
    ]);
    expect((await fetchNextStopNames(["JUB1"])).get("JUB1")).toBe("시청");
  });

  it("종점은 이름이 없고, 한 번 확인한 정류장은 다시 묻지 않는다", async () => {
    getRoutePassesForNodes.mockResolvedValue([{ routeId: "R1", nodeId: "1", order: 9 }]);
    getFollowingStops.mockResolvedValue([]);
    expect((await fetchNextStopNames(["1"])).size).toBe(0);
    await fetchNextStopNames(["1"]);
    expect(getRoutePassesForNodes).toHaveBeenCalledTimes(1);
  });
});
