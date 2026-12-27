/**
 * 도착 정보를 얼마나 자주 새로 받고, 언제부터 옛 값으로 볼지.
 *
 * 왜 필요한가(2026-12-26 제보: 버스가 바로 앞인데 15분). 앱을 내려 두면 갱신이
 * 멈추는데, 다시 열면 새 값이 올 때까지 몇 분 전 시간이 "방금 갱신"처럼 보였다.
 * 오래된 도착 시간은 없는 것보다 나쁘므로, 옛 값은 지우고 불러오는 중으로 보여 준다.
 */
export const ARRIVAL_REFRESH_MS = 20_000;

/** 갱신 한 번(20초)에 느린 응답을 기다리는 여유 10초. 평소 갱신에는 걸리지 않는다. */
export const ARRIVAL_STALE_MS = 30_000;

/** 받은 값이 화면에 두기에 너무 오래됐는지. 받은 값이 없으면 지울 것도 없다. */
export function isArrivalStale(receivedAt: number | null, now: number): boolean {
  return receivedAt != null && now - receivedAt >= ARRIVAL_STALE_MS;
}
