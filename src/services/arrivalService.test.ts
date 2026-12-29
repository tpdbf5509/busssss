import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Route } from "@/types/route";

const getSttnAcctoArvlPrearngeInfoList = vi.fn();
const findNearestApproachingBus = vi.fn();
const fetchBisArrivals = vi.fn();

vi.mock("@/api/tago", () => ({
  getSttnAcctoArvlPrearngeInfoList: (...args: unknown[]) =>
    getSttnAcctoArvlPrearngeInfoList(...args),
}));

vi.mock("@/api/jeonjuBis", () => ({
  fetchBisArrivals: (...args: unknown[]) => fetchBisArrivals(...args),
}));

vi.mock("@/services/busLocationService", () => ({
  findNearestApproachingBus: (...args: unknown[]) => findNearestApproachingBus(...args),
}));

const { fetchArrivalInfo, clearArrivalCache, ArrivalUnavailableError } = await import("@/services/arrivalService");

/** 제보된 상황: 75번 전북대종점 → 평화동종점 */
const route75 = {
  id: "305001493",
  number: "75",
  start: "전북대종점",
  end: "평화동종점",
} as Route;

const NODE = "305100650"; // 전주대학교 (순번 35)
const ROUTE_ID = "JUB305001493";

beforeEach(() => {
  clearArrivalCache();
  getSttnAcctoArvlPrearngeInfoList.mockReset();
  findNearestApproachingBus.mockReset();
  // 기본은 BIS 조회 실패(null). BIS가 없어도 앱이 돌아가야 한다.
  fetchBisArrivals.mockReset();
  fetchBisArrivals.mockResolvedValue(null);
});

describe("TAGO 정류장 ID 형식 (회귀)", () => {
  it('TAGO에는 "JUB" 접두사를 붙여서 조회한다', async () => {
    // 우리 DB 값(305100650)을 그대로 넘기면 TAGO가 오류 대신 빈 목록을
    // 돌려줘 "도착 예정 버스 없음"과 구분이 안 됐다. 실측 확인:
    //   305100650    → totalCount 0
    //   JUB305100650 → totalCount 5 (165번 333초 후, 7정거장 전)
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([]);
    findNearestApproachingBus.mockResolvedValue({ hasLiveData: false, bus: null });

    await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(getSttnAcctoArvlPrearngeInfoList).toHaveBeenCalledWith("JUB305100650");
  });

  it("이미 접두사가 붙어 있으면 두 번 붙이지 않는다", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([]);
    findNearestApproachingBus.mockResolvedValue({ hasLiveData: false, bus: null });

    await fetchArrivalInfo(`JUB${NODE}`, ROUTE_ID, "75", undefined, route75);

    expect(getSttnAcctoArvlPrearngeInfoList).toHaveBeenCalledWith("JUB305100650");
  });
});

describe("도착 시간이 실제와 다른 문제 (회귀, 2026-12-25 제보)", () => {
  it("이미 지나간 버스의 시간을 다음 버스에 붙이지 않는다 — 32정거장 전인데 1분", async () => {
    // TAGO는 몇 분 전 목록에 멈춰 있어 지나간 버스가 "79초, 2정거장"으로 남았고
    // GPS가 본 다음 버스는 32정거장 전이었다. 하한 검사가 없어 "1분"이 떴다.
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([
      { routeid: ROUTE_ID, arrtime: "79", arrprevstationcnt: "2" },
    ]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 32, vehicleNo: "1312" },
    });

    const info = await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(info).toEqual({ minutes: null, stopsAway: 32 });
  });

  it("전주시 도착 목록에 같은 차량이 있으면 TAGO보다 먼저 쓴다", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([
      { routeid: ROUTE_ID, arrtime: "752", arrprevstationcnt: "9" },
    ]);
    fetchBisArrivals.mockResolvedValue([
      { routeId: "305001492", minutes: 1, stopsAway: 1, vehicleNo: "1770" }, // 반대 방향
      { routeId: "305001493", minutes: 9, stopsAway: 6, vehicleNo: "1770" },
    ]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 6, vehicleNo: "1770" },
    });

    const info = await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(info).toEqual({ minutes: 9, stopsAway: 6 });
    expect(fetchBisArrivals).toHaveBeenCalledWith(NODE); // JUB 접두사 없이
  });

  it("TAGO 조회가 실패해도 GPS와 전주시 정보로 보여준다", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockRejectedValue(new Error("504"));
    fetchBisArrivals.mockResolvedValue([
      { routeId: "305001493", minutes: 3, stopsAway: 2, vehicleNo: "1770" },
    ]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 2, vehicleNo: "1770" },
    });

    const info = await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(info).toEqual({ minutes: 3, stopsAway: 2 });
  });
});

describe("시간 출처 — 근거 없는 시간은 만들지 않는다 (회귀)", () => {
  it("TAGO 예측이 쓸 만하면 그대로 보여준다", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([
      { routeid: ROUTE_ID, arrtime: "240", arrprevstationcnt: "3" }, // 4분
    ]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 3, vehicleNo: "전주1309" },
    });

    const info = await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(info?.minutes).toBe(4);
    expect(info?.stopsAway).toBe(3);
  });

  it("TAGO에 시간이 없으면 시간을 지어내지 않고 정거장 수만 남긴다", async () => {
    // 예전에는 여기서 노선 평균 속도(busPace)로 시간을 만들었는데, 실측 결과
    // 2~3배 부풀려져 있었다(104번: 우리 6분 vs TAGO·네이버 2분). 실제보다 길게
    // 알려주면 사용자가 버스를 놓치므로, 근거가 없으면 시간을 비운다.
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 3, vehicleNo: "전주1309" },
    });

    const info = await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(info?.minutes).toBeNull();
    expect(info?.stopsAway).toBe(3);
  });
});

describe("fetchArrivalInfo — TAGO에 없는 버스 (회귀)", () => {
  it("TAGO 예측이 없어도 GPS로 다가오는 버스가 보이면 정거장 수를 알려준다", async () => {
    // TAGO 도착예정 목록에는 어느 정도 가까워진 버스만 올라온다. 버스가 순번
    // 11, 즐겨찾기는 순번 35라 아직 안 잡힌 상태 — 예전에는 이때 GPS를 보지도
    // 않고 "정보 없음"을 내보냈다.
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 24, vehicleNo: "전주2040" },
    });

    const info = await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(info).not.toBeNull();
    expect(info?.stopsAway).toBe(24);
    expect(info?.minutes).toBeNull(); // 시간은 근거가 없어 표시하지 않는다
  });

  it("확인된 버스가 모두 정류장을 지났으면 여전히 정보 없음", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([]);
    findNearestApproachingBus.mockResolvedValue({ hasLiveData: true, bus: null });

    expect(await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75)).toBeNull();
  });

  it("GPS 데이터 자체가 없으면(운행 종료 등) 정보 없음", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([]);
    findNearestApproachingBus.mockResolvedValue({ hasLiveData: false, bus: null });

    expect(await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75)).toBeNull();
  });

  it("TAGO 예측이 있고 정거장 수와 맞으면 시간을 함께 보여준다", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([
      { routeid: ROUTE_ID, arrtime: "180", arrprevstationcnt: "2" },
    ]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 2, vehicleNo: "전주2040" },
    });

    const info = await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(info?.minutes).toBe(3);
    expect(info?.stopsAway).toBe(2);
  });

  it("멈춰 있던 TAGO 시간은 버스가 지나온 만큼 줄여서 보여준다", async () => {
    // TAGO는 6정거장 전일 때의 14분에 멈춰 있고 버스는 이미 1정거장 앞이다.
    // 실측 도착은 2분 안쪽이었다. 14분을 그대로 보여주면 버스를 놓친다.
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([
      { routeid: ROUTE_ID, arrtime: "840", arrprevstationcnt: "6" },
    ]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 1, vehicleNo: "전주2040" },
    });

    const info = await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(info?.minutes).toBe(2);
    expect(info?.stopsAway).toBe(1);
  });
});

describe("fetchArrivalInfo — 기점에 서 있는 버스", () => {
  /* 실측(2026-10-04 13:30, 101번 평화동종점→전북대종점): 가장 가까운 버스가
     기점(노선 1번 정류장)에 서 있으면 TAGO 도착 목록에 그 버스가 없다. 위치로는
     "3정거장 전"이라 곧 올 것처럼 보이지만 실제로는 출발 전이다. */
  it("TAGO에 없고 GPS 버스가 기점에 있으면 기점 대기로 알린다", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 3, vehicleNo: "전주1309", atOrigin: true },
    });

    const info = await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(info).toEqual({ minutes: null, stopsAway: 3, atOrigin: true });
  });

  it("기점이 아니면 예전과 같은 모양이다 (atOrigin을 붙이지 않는다)", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 3, vehicleNo: "전주1309", atOrigin: false },
    });

    const info = await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(info).toEqual({ minutes: null, stopsAway: 3 });
  });

  it("기점에 있어도 TAGO가 쓸 만한 시간을 주면 시간도 함께 넘긴다", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([
      { routeid: ROUTE_ID, arrtime: "300", arrprevstationcnt: "3" }, // 5분
    ]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 3, vehicleNo: "전주1309", atOrigin: true },
    });

    const info = await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(info).toEqual({ minutes: 5, stopsAway: 3, atOrigin: true });
  });
});

describe("연결 실패와 오는 버스 없음", () => {
  it("아무 데서도 답을 못 받으면 '없음'이라고 하지 않고 실패로 알린다", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockRejectedValue(new Error("offline"));
    findNearestApproachingBus.mockResolvedValue({ hasLiveData: false, bus: null, liveDataMiss: "error" });

    await expect(
      fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75),
    ).rejects.toBeInstanceOf(ArrivalUnavailableError);
  });

  it("운행 차량이 0대라고 확인했으면 도착 목록이 실패해도 '없음'이다", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockRejectedValue(new Error("offline"));
    findNearestApproachingBus.mockResolvedValue({ hasLiveData: false, bus: null, liveDataMiss: "empty" });
    expect(await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75)).toBeNull();
  });

  it("실패는 저장하지 않아 다시 부르면 바로 새로 받는다", async () => {
    getSttnAcctoArvlPrearngeInfoList.mockRejectedValueOnce(new Error("offline"));
    findNearestApproachingBus.mockResolvedValueOnce({ hasLiveData: false, bus: null, liveDataMiss: "error" });
    await expect(fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75)).rejects.toThrow();

    getSttnAcctoArvlPrearngeInfoList.mockResolvedValue([]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 5, vehicleNo: "1312" },
    });
    expect(await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75)).toEqual({
      minutes: null,
      stopsAway: 5,
    });
  });
});

describe("TAGO가 느릴 때 (2026-12-28 속도 조사)", () => {
  /** 풀지 않는 한 끝나지 않는 TAGO 응답 */
  function slowTago() {
    let release: (items: unknown[]) => void = () => {};
    getSttnAcctoArvlPrearngeInfoList.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    return (items: unknown[]) => release(items);
  }

  it("전주시 도착 목록에 같은 차량이 있으면 TAGO를 기다리지 않는다", async () => {
    slowTago(); // 끝내 오지 않는다
    fetchBisArrivals.mockResolvedValue([
      { routeId: "305001493", minutes: 9, stopsAway: 6, vehicleNo: "1770" },
    ]);
    findNearestApproachingBus.mockResolvedValue({
      hasLiveData: true,
      bus: { stopsAway: 6, vehicleNo: "1770" },
    });

    const info = await fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);

    expect(info).toEqual({ minutes: 9, stopsAway: 6 });
  });

  it("TAGO가 꼭 필요한데 늦으면 정거장 수를 먼저 주고, 오면 시간을 채운다", async () => {
    // 앞 시험이 남긴 진짜 타이머(요청 대기열)가 끝나야 가짜 시계가 맞게 돈다.
    await new Promise((resolve) => setTimeout(resolve, 20));
    vi.useFakeTimers();
    try {
      const release = slowTago();
      findNearestApproachingBus.mockResolvedValue({
        hasLiveData: true,
        bus: { stopsAway: 12, vehicleNo: "1312" }, // 전주시 목록에 없는 먼 버스
      });
      const refined: unknown[] = [];

      const request = fetchArrivalInfo(
        NODE,
        ROUTE_ID,
        "75",
        { onRefine: (info) => refined.push(info) },
        route75,
      );
      await vi.advanceTimersByTimeAsync(1_600);
      expect(await request).toEqual({ minutes: null, stopsAway: 12 });

      release([{ routeid: ROUTE_ID, arrtime: "720", arrprevstationcnt: "12" }]);
      await vi.advanceTimersByTimeAsync(10);

      expect(refined).toEqual([{ minutes: 12, stopsAway: 12 }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("GPS로 버스를 못 찾았으면 TAGO가 늦어도 끝까지 기다린다", async () => {
    // 앞 시험이 남긴 진짜 타이머(요청 대기열)가 끝나야 가짜 시계가 맞게 돈다.
    await new Promise((resolve) => setTimeout(resolve, 20));
    vi.useFakeTimers();
    try {
      const release = slowTago();
      findNearestApproachingBus.mockResolvedValue({ hasLiveData: false, bus: null, liveDataMiss: "error" });

      const request = fetchArrivalInfo(NODE, ROUTE_ID, "75", undefined, route75);
      let done = false;
      void request.then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(done).toBe(false);

      release([{ routeid: ROUTE_ID, arrtime: "240", arrprevstationcnt: "3" }]);
      await vi.advanceTimersByTimeAsync(10);
      expect(await request).toEqual({ minutes: 4, stopsAway: 3 });
    } finally {
      vi.useRealTimers();
    }
  });
});
