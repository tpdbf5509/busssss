import type { NearestBusResult } from "@/services/busLocationService";
import type { ArrivalInfo } from "@/services/arrivalService";
import { isArrivalTimePlausible } from "@/lib/arrivalPlausibility";
import { arrivalMinutesFromSeconds } from "@/lib/formatArrival";

/**
 * GPS로 본 버스에 "그 버스의" 도착 시간을 붙인다.
 *
 * 왜 필요한가(실측 2026-12-25 19:07~, 75번·104번·165번 등).
 * TAGO 도착 목록은 몇 분씩 똑같은 값에 멈춰 있다가 한꺼번에 바뀐다. 그 사이에도
 * 버스는 달리므로 두 가지가 틀어졌다.
 * - 이미 지나간 버스의 "79초, 2정거장"이 목록에 남아 있고, GPS에는 다음 버스가
 *   32정거장 전이라 화면에 "1분 · 32정거장 전"이 떴다.
 * - 같은 버스여도 몇 분 전의 남은 시간을 그대로 보여 줘 실제보다 늦게 말했다.
 *
 * 그래서 시간은 이 순서로 고른다.
 * 1. 전주시 교통정보센터(BIS) 목록에서 GPS와 차량번호가 같은 버스의 시간.
 * 2. 없으면 TAGO. 단 GPS로 확인한 정거장 수에 맞춰 줄여서 쓴다.
 * 3. 둘 다 맞지 않으면 시간 없이 정거장 수만.
 */

/** 전주시 교통정보센터 도착 예정 한 줄. */
export interface BisArrival {
  /** brtStdid (JUB 접두사 없음) */
  routeId: string;
  minutes: number;
  stopsAway: number;
  vehicleNo: string;
}

/** TAGO 도착 예정 한 줄. 차량번호가 없어 어느 버스인지 직접 알 수 없다. */
export interface TagoArrival {
  seconds: number;
  stopsAway: number | null;
}

/** TAGO 응답 항목에서 쓸 값만 꺼낸다. 시간이 없거나 이상하면 null. */
export function parseTagoArrival(item: Record<string, string>): TagoArrival | null {
  const rawSeconds = item.arrtime1 ?? item.arrtime;
  const seconds = Number(rawSeconds);
  if (rawSeconds == null || Number.isNaN(seconds) || seconds < 0) return null;

  const rawStops = item.arrprevstationcnt1 ?? item.arrprevstationcnt;
  const stops = Number(rawStops);
  return {
    seconds,
    stopsAway: rawStops == null || Number.isNaN(stops) ? null : Math.max(0, stops),
  };
}

/** "전주75자1309"와 "1309 "처럼 표기가 달라도 같은 차량으로 본다. */
export function vehicleKey(vehicleNo: string): string {
  return vehicleNo.replace(/\D/g, "").slice(-4);
}

/**
 * TAGO 값을 지금 위치의 버스에 맞춘다.
 *
 * TAGO 값은 멈춰 있을 수 있어서, 거기 적힌 정거장 수는 지금보다 많거나 같다
 * (버스는 다가오기만 한다). 그래서 GPS보다 정거장 수가 적은 항목은 이미 지나간
 * 앞 버스의 것이므로 버린다. 1정거장까지는 두 시스템이 정류장을 넘기는 순간이
 * 달라 생기는 차이로 보고 받아 준다.
 *
 * 남은 항목 중 GPS와 가장 가까운 것을 골라, 그 예측의 "정거장당 시간"은 그대로
 * 두고 이미 지나온 만큼만 뺀다. 노선 평균 속도로 시간을 지어내던 예전 방식
 * (busPace)과 다르다. 이 구간을 두고 TAGO가 낸 예측 안에서만 줄인다.
 */
function tagoMinutesForBus(tago: TagoArrival[], stopsAway: number): number | null {
  let best: { seconds: number; stops: number } | null = null;
  for (const { seconds, stopsAway: stops } of tago) {
    if (stops == null || stops < stopsAway - 1) continue;
    if (!best || stops < best.stops) best = { seconds, stops };
  }
  if (!best) return null;

  const ratio = best.stops > stopsAway ? stopsAway / best.stops : 1;
  return arrivalMinutesFromSeconds(best.seconds * ratio);
}

/**
 * TAGO 값이 있어야 답이 정해지는지.
 *
 * TAGO는 가끔 몇 초씩 걸린다(실측 2026-12-28, 서버 기록 24시간: 4건 중 1건이 2초
 * 넘음, 10건 중 1건은 5초 넘음). 그런데 교통정보센터(BIS)에서 같은 차량의 시간이
 * 오면 resolveArrival은 TAGO를 보지 않는다. 그럴 때 TAGO를 기다리면 화면만
 * 늦어지므로, 호출부가 이 함수로 먼저 가려 기다리지 않는다.
 * resolveArrival의 분기와 같은 순서로 따라가야 한다. 바꾸면 둘을 함께 고친다.
 */
export function tagoNeeded(gps: NearestBusResult | null, bis: BisArrival[] | null): boolean {
  if (gps?.hasLiveData) {
    if (!gps.bus) return false; // 보이는 버스가 모두 지나감
    const key = vehicleKey(gps.bus.vehicleNo);
    const sameBus = key ? bis?.find((b) => vehicleKey(b.vehicleNo) === key) : undefined;
    return !(sameBus && isArrivalTimePlausible(sameBus.minutes, gps.bus.stopsAway));
  }
  if ((bis?.length ?? 0) > 0) return false;
  if (gps?.liveDataMiss === "empty" && bis) return false;
  return true;
}

/**
 * 한 노선의 도착 정보를 정한다. 홈과 정류장 화면이 함께 써서, 같은 버스가
 * 화면마다 다른 시간으로 보이지 않게 한다.
 *
 * @param gps  GPS 확인 결과. 아직 확인할 수 없으면 null
 * @param bis  이 노선의 BIS 항목. 조회에 실패했으면 null(빈 목록과 다르다)
 * @param tago 이 노선의 TAGO 항목
 */
export function resolveArrival(
  gps: NearestBusResult | null,
  bis: BisArrival[] | null,
  tago: TagoArrival[],
): ArrivalInfo | null {
  if (!gps || !gps.hasLiveData) {
    // GPS로 확인할 수 없으면 도착 목록만으로 답한다.
    const nearestBis = [...(bis ?? [])].sort((a, b) => a.minutes - b.minutes)[0];
    if (nearestBis) return { minutes: nearestBis.minutes, stopsAway: nearestBis.stopsAway };

    // GPS에도 이 노선 버스가 0대이고 BIS에도 없으면, TAGO에 남은 것은 멈춘
    // 목록에 남은 지나간 버스다.
    if (gps?.liveDataMiss === "empty" && bis) return null;

    const nearestTago = [...tago].sort((a, b) => a.seconds - b.seconds)[0];
    if (!nearestTago) return null;
    return {
      minutes: arrivalMinutesFromSeconds(nearestTago.seconds),
      stopsAway: nearestTago.stopsAway,
    };
  }

  if (!gps.bus) return null; // GPS로 확인되는 모든 버스가 이미 지나감

  const { stopsAway, vehicleNo, atOrigin } = gps.bus;
  const key = vehicleKey(vehicleNo);
  const sameBus = key ? bis?.find((b) => vehicleKey(b.vehicleNo) === key) : undefined;

  const candidates = [sameBus?.minutes ?? null, tagoMinutesForBus(tago, stopsAway)];
  const minutes =
    candidates.find((m) => m != null && isArrivalTimePlausible(m, stopsAway)) ?? null;

  // 기점에 서 있는 버스는 출발 전이다(ArrivalInfo.atOrigin 참고).
  return { minutes, stopsAway, ...(atOrigin ? { atOrigin: true as const } : {}) };
}
