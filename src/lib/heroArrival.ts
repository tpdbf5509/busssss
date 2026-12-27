import type { Favorite } from "@/types";
import type { CommuteSlot } from "@/lib/commute";
import type { ArrivalInfo } from "@/services/arrivalService";
import {
  reliabilityChipKind,
  type ReliabilityChipKind,
  type ReliabilityState,
} from "@/lib/reliability";

/**
 * 홈 히어로 카드(DESIGN.md 7-3)에 필요한 순수 계산을 모아 둔다.
 * 화면 코드에서 분기하면 6가지 상태가 여러 곳에 흩어져 서로 어긋나기 쉽다.
 */

/**
 * 히어로에 올릴 즐겨찾기를 고른다.
 *
 * 남은 분과 정거장 수가 있는 종류는 정류장+노선(stop_route)뿐이라 이것만
 * 올라올 수 있다. 사용자가 고정(pinned)한 stop_route가 먼저이고, 없으면
 * 목록에서 첫 번째 stop_route다. 고정한 즐겨찾기를 지우면 고정이 사라지므로
 * 저절로 첫 번째 stop_route로 돌아간다. 예전 저장값처럼 pinned가 없는
 * 항목은 고정하지 않은 것으로 본다.
 */
export function pickHeroFavorite(favorites: Favorite[]): Favorite | null {
  const stopRoutes = favorites.filter((f) => f.type === "stop_route");
  return stopRoutes.find((f) => f.pinned === true) ?? stopRoutes[0] ?? null;
}

/**
 * 시간대별 "내 정류장"(6단계)을 반영해 히어로에 올릴 즐겨찾기를 고른다.
 *
 * slot이 있고 그 시간대로 지정한 stop_route가 있으면 그것이다. 그 밖에는 모두
 * 5단계까지의 규칙(pickHeroFavorite: 고정 → 첫 번째 stop_route)으로 돌아간다.
 * 시간대 기능을 끄면 slot이 null이라 5단계와 똑같이 동작한다(회귀 없음).
 * 시간대 밖이거나 그 시간대에 지정한 즐겨찾기가 없을 때도 같다(12장 "6단계").
 */
export function pickHeroFavoriteForSlot(
  favorites: Favorite[],
  slot: CommuteSlot | null,
): Favorite | null {
  if (slot) {
    const designated = favorites.find((f) => f.type === "stop_route" && f.commute === slot);
    if (designated) return designated;
  }
  return pickHeroFavorite(favorites);
}

/**
 * 히어로의 상태.
 * - loading: 불러오는 중 (데이터 없음)
 * - normal: 보통. 지연 의심도 화면 모양은 보통과 같고 칩만 다르다
 * - arriving: 곧 도착
 * - stopsOnly: 시간 불확실 (시간은 못 믿고 정거장 수만 있음)
 * - atOrigin: 기점 대기. 시간이 없고, 가장 가까운 버스가 노선 첫 정류장(기점)에
 *   서 있다. 정거장 수로는 곧 올 것처럼 보이지만 출발 전이다.
 * - empty: 확인해 보니 오는 버스가 없음
 * - error: 서버에 연결하지 못해 알 수 없음
 */
export type HeroState =
  | "loading"
  | "normal"
  | "arriving"
  | "stopsOnly"
  | "atOrigin"
  | "empty"
  | "error";

export interface HeroArrivalView {
  state: HeroState;
  minutes: number | null;
  /** normal에서 null이면 "시간은 있는데 정거장 수가 없는" 경우다. */
  stopsAway: number | null;
  chip: ReliabilityChipKind | null;
}

type FetchStatus = "idle" | "loading" | "success" | "empty" | "error";

/**
 * useArrivalInfo의 결과를 7-3 표의 상태로 바꾼다.
 *
 * 판단 순서가 중요하다. 곧 도착을 시간 불확실보다 먼저 본다 — 시간을 못
 * 믿어도 GPS로 확인한 정거장 수가 0이면 버스는 코앞이다.
 * 기점 대기는 시간이 없을 때만 본다. TAGO가 쓸 만한 시간을 주면 그 시간이
 * 출발 전 대기까지 담은 값이라 보통으로 보여 준다.
 */
export function heroArrivalView(
  data: ArrivalInfo | null,
  status: FetchStatus,
  reliability: ReliabilityState,
): HeroArrivalView {
  if (!data) {
    // 조회 전(idle)도 스켈레톤으로 둔다. 노선 목록을 받기 전에는 조회를
    // 시작하지 않는데(HomeScreen의 routesLoaded), 그 사이에도 카드 자리는
    // 바로 보여야 한다.
    return {
      state: status === "error" || status === "empty" ? status : "loading",
      minutes: null,
      stopsAway: null,
      chip: null,
    };
  }

  const { minutes, stopsAway } = data;

  // 시간도 정거장 수도 없으면 보여 줄 값이 하나도 없다. arrivalService는
  // 이런 값을 만들지 않지만, 만약 오면 확인된 버스가 없는 것과 같다.
  if (minutes == null && stopsAway == null) {
    return { state: "empty", minutes: null, stopsAway: null, chip: null };
  }

  const state: HeroState =
    (minutes != null && minutes <= 0) || (stopsAway != null && stopsAway <= 0)
      ? "arriving"
      : minutes == null
        ? data.atOrigin
          ? "atOrigin"
          : "stopsOnly"
        : "normal";

  // 지연 의심이 가장 먼저다. 그다음, 시간이 없는 값(minutes === null)에는 칩을
  // 붙이지 않는다. 예전에는 "확인 중" 칩을 붙였는데, 바로 위 줄이 이미 "시간
  // 확인 중"이라 한 카드에서 같은 말을 두 번 했다. 기점 대기도 확인할 시간이
  // 아직 없는 것이라 칩이 없다.
  const chip: ReliabilityChipKind | null = reliability.delayed
    ? "delay"
    : minutes == null
      ? null
      : reliabilityChipKind(reliability);

  return { state, minutes, stopsAway, chip };
}

/** 미니 노선도에 그리는 칸 수. 핀까지 최대 5정거장을 그린다. */
export const MINI_ROUTE_CELLS = 5;

export type MiniRouteBus =
  /** 노드 위치. 0이 왼쪽 끝, MINI_ROUTE_CELLS가 내 정류장(핀)이다. */
  | { kind: "cell"; index: number }
  /** stopsAway가 0 이하 — 핀 바로 왼쪽에 붙인다. */
  | { kind: "atPin" };

export interface MiniRouteLayout {
  /** null이면 정거장 수를 몰라 마커를 그리지 않는다. */
  bus: MiniRouteBus | null;
  /** 5칸 밖에 남은 정거장 수("+N"). 없으면 0. */
  overflow: number;
}

/**
 * 남은 정거장 수를 미니 노선도의 버스 위치로 바꾼다(DESIGN.md 7-4).
 * 추가 조회 없이 stopsAway 하나로만 그린다. 위치는 stopsAway를 그대로
 * 따른다 — 분이 0 이하여도 stopsAway가 3이면 3칸 위치다.
 */
export function miniRouteLayout(stopsAway: number | null): MiniRouteLayout {
  if (stopsAway == null || Number.isNaN(stopsAway)) return { bus: null, overflow: 0 };

  // formatArrivalText와 같은 반올림. 실제 값은 이미 정수로 온다.
  const stops = Math.round(stopsAway);
  if (stops <= 0) return { bus: { kind: "atPin" }, overflow: 0 };

  if (stops > MINI_ROUTE_CELLS) {
    return { bus: { kind: "cell", index: 0 }, overflow: stops - MINI_ROUTE_CELLS };
  }
  return { bus: { kind: "cell", index: MINI_ROUTE_CELLS - stops }, overflow: 0 };
}

/**
 * 갱신 시각 문구.
 *
 * receivedAt은 "값이 바뀐 때"가 아니라 "새 응답을 받은 때"다. 같은 값이
 * 다시 와도 갱신된 것이다. 1분 미만은 "방금", 그 뒤는 내림한 분이다.
 */
export function updatedLabel(receivedAt: number | null, now: number, refreshing: boolean): string {
  if (refreshing) return "갱신 중";
  if (receivedAt == null) return "";
  const elapsedMin = Math.floor(Math.max(0, now - receivedAt) / 60_000);
  return elapsedMin < 1 ? "방금 갱신" : `${elapsedMin}분 전 갱신`;
}
