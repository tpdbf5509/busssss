import { describe, it, expect, beforeEach, vi } from "vitest";

const getSttnAcctoArvlPrearngeInfoList = vi.fn();
const fetchBisArrivals = vi.fn();
const findNearestApproachingBus = vi.fn();
const fetchRoutesForStop = vi.fn();

vi.mock("@/api/tago", () => ({
  getSttnAcctoArvlPrearngeInfoList: (...args: unknown[]) =>
    getSttnAcctoArvlPrearngeInfoList(...args),
}));
vi.mock("@/api/jeonju", () => ({ searchStationsCache: vi.fn() }));
vi.mock("@/api/jeonjuBis", () => ({
  fetchBisArrivals: (...args: unknown[]) => fetchBisArrivals(...args),
}));
vi.mock("@/services/routeService", () => ({
  fetchRoutesForStop: (...args: unknown[]) => fetchRoutesForStop(...args),
}));
vi.mock("@/services/busLocationService", () => ({
  findNearestApproachingBus: (...args: unknown[]) => findNearestApproachingBus(...args),
}));

const { fetchRoutesForStation } = await import("@/services/stationService");

beforeEach(() => {
  vi.resetAllMocks();
  fetchRoutesForStop.mockResolvedValue([
    { id: "305001493", number: "75", name: "본선75" },
    { id: "305001140", number: "165", name: "본선165" },
    { id: "305001584", number: "820", name: "본선820" },
  ]);
});

describe("정류장 화면의 도착 시간 (홈과 같은 규칙)", () => {
  it("노선마다 GPS로 본 버스의 시간만 붙인다", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([
      // 이미 지나간 75번이 TAGO 목록에 남아 있다.
      { routeid: "JUB305001493", arrtime: "79", arrprevstationcnt: "2", routetp: "일반버스" },
    ]);
    // 165번은 TAGO에는 없고 전주시 목록에만 있다.
    fetchBisArrivals.mockResolvedValue([
      { routeId: "305001140", minutes: 3, stopsAway: 4, vehicleNo: "1769" },
    ]);
    findNearestApproachingBus.mockImplementation(async (route: { id: string }) => ({
      hasLiveData: true,
      bus:
        route.id === "305001493"
          ? { stopsAway: 32, vehicleNo: "1312" }
          : { stopsAway: 4, vehicleNo: "1769" },
    }));

    const [r75, r165, r820] = await fetchRoutesForStation("JUB305100650");

    expect(r75).toMatchObject({ routeNo: "75", arrtime: undefined, arrprevstationcnt: 32 });
    expect(r165).toMatchObject({ routeNo: "165", arrtime: 180, arrprevstationcnt: 4 });
    // 도착 정보가 없는 노선도 목록에는 남고, 위치 조회는 하지 않는다.
    expect(r820).toMatchObject({ routeNo: "820", arrtime: undefined, arrprevstationcnt: undefined });
    expect(findNearestApproachingBus).toHaveBeenCalledTimes(2);
  });
});
