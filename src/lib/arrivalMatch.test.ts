import { describe, it, expect } from "vitest";
import { parseTagoArrival, resolveArrival } from "./arrivalMatch";

const live = (stopsAway: number, vehicleNo = "1770") => ({
  hasLiveData: true,
  bus: { stopsAway, vehicleNo },
});
const bis = (minutes: number, stopsAway: number, vehicleNo = "1770") => ({
  routeId: "305001095",
  minutes,
  stopsAway,
  vehicleNo,
});

describe("resolveArrival — GPS로 버스를 확인했을 때", () => {
  it("차량번호 표기가 달라도 같은 버스의 BIS 시간을 쓴다", () => {
    expect(resolveArrival(live(6, "전주75자1770"), [bis(9, 6, "1770 ")], [])).toEqual({
      minutes: 9,
      stopsAway: 6,
    });
  });

  it("BIS에 다른 차량만 있으면 그 시간을 붙이지 않는다", () => {
    expect(resolveArrival(live(20), [bis(2, 1, "1390")], [])).toEqual({
      minutes: null,
      stopsAway: 20,
    });
  });

  it("차량번호를 모르면 BIS와 맞추지 않는다", () => {
    expect(resolveArrival(live(6, ""), [bis(9, 6, "")], [])?.minutes).toBeNull();
  });

  it("같은 노선 버스가 둘이면 GPS 위치에 맞는 TAGO 항목을 고른다", () => {
    // 5002번: 앞차(159초, 2정거장)는 지나갔고 GPS로 보이는 건 뒤차다.
    const tago = [
      { seconds: 159, stopsAway: 2 },
      { seconds: 1200, stopsAway: 10 },
    ];
    expect(resolveArrival(live(8), null, tago)).toEqual({ minutes: 16, stopsAway: 8 });
  });

  it("정거장 수가 1개 적은 것까지는 같은 버스로 보고 시간을 늘리지 않는다", () => {
    expect(resolveArrival(live(4), null, [{ seconds: 240, stopsAway: 3 }])?.minutes).toBe(4);
    expect(resolveArrival(live(5), null, [{ seconds: 240, stopsAway: 3 }])?.minutes).toBeNull();
  });

  it("정거장 수가 없는 TAGO 항목은 어느 버스인지 몰라 쓰지 않는다", () => {
    expect(resolveArrival(live(4), null, [{ seconds: 240, stopsAway: null }])?.minutes).toBeNull();
  });

  it("같은 차량의 BIS 시간도 정거장 수에 비해 너무 길면 쓰지 않는다", () => {
    expect(resolveArrival(live(1), [bis(14, 9)], [])?.minutes).toBeNull();
  });

  it("모든 버스가 지나갔으면 목록에 남아 있어도 정보 없음이다", () => {
    const passed = { hasLiveData: true, bus: null };
    expect(resolveArrival(passed, [bis(1, 1)], [{ seconds: 79, stopsAway: 2 }])).toBeNull();
  });
});

describe("resolveArrival — GPS로 확인할 수 없을 때", () => {
  const tago = [{ seconds: 200, stopsAway: 3 }];

  it("BIS가 있으면 TAGO보다 먼저 쓴다", () => {
    expect(resolveArrival(null, [bis(5, 4), bis(2, 1, "1390")], tago)).toEqual({
      minutes: 2,
      stopsAway: 1,
    });
  });

  it("GPS에 버스가 0대이고 BIS에도 없으면 TAGO에만 남은 버스는 믿지 않는다", () => {
    const empty = { hasLiveData: false, bus: null, liveDataMiss: "empty" as const };
    expect(resolveArrival(empty, [], tago)).toBeNull();
    // BIS 조회가 실패했으면 확인한 것이 없으므로 예전처럼 TAGO를 보여준다.
    expect(resolveArrival(empty, null, tago)).toEqual({ minutes: 3, stopsAway: 3 });
  });

  it("GPS 조회가 실패했으면 TAGO를 그대로 쓴다", () => {
    const error = { hasLiveData: false, bus: null, liveDataMiss: "error" as const };
    expect(resolveArrival(error, [], tago)).toEqual({ minutes: 3, stopsAway: 3 });
  });
});

describe("parseTagoArrival", () => {
  it("시간이 없거나 이상한 항목은 버리고, 정거장 수가 없으면 null로 둔다", () => {
    expect(parseTagoArrival({ arrtime: "79", arrprevstationcnt: "2" })).toEqual({
      seconds: 79,
      stopsAway: 2,
    });
    expect(parseTagoArrival({ arrtime: "79" })).toEqual({ seconds: 79, stopsAway: null });
    expect(parseTagoArrival({ arrprevstationcnt: "2" })).toBeNull();
    expect(parseTagoArrival({ arrtime: "-1" })).toBeNull();
  });
});
