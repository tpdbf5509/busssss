import { getSttnAcctoArvlPrearngeInfoList } from "@/api/tago";
import { searchStationsCache } from "@/api/jeonju";
import { fetchBisArrivals } from "@/api/jeonjuBis";
import { fetchRoutesForStop } from "@/services/routeService";
import { findNearestApproachingBus } from "@/services/busLocationService";
import { getRouteCategory, type RouteCategory } from "@/lib/routeCategory";
import { parseTagoArrival, resolveArrival, type TagoArrival } from "@/lib/arrivalMatch";
import type { Route, Station } from "@/types/route";

function mapToStation(raw: Record<string, string>): Station {
  return {
    id: raw.nodeid ?? "",
    name: raw.nodenm ?? "",
    arsId: raw.nodeno ?? "",
    lat: raw.gpslati ? Number(raw.gpslati) : null,
    lng: raw.gpslong ? Number(raw.gpslong) : null,
  };
}

export async function searchStations(query: string): Promise<Station[]> {
  const raw = await searchStationsCache(query);
  return raw
    .filter((r) => r.nodeid && r.nodenm)
    .map(mapToStation);
}

export interface StationRoute {
  routeId: string;
  routeNo: string;
  /**
   * 우리 DB의 노선. 방면을 보여 주고 노선 상세를 열 때 쓴다.
   * 예전에는 화면이 노선 "번호"로 다시 찾아서, 번호가 같은 다른 노선의 방면이 나오고
   * 누르면 그 노선이 열렸다(노선·정류장 조합의 51%가 틀릴 수 있었다). 이 목록을 만든
   * 노선을 그대로 넘기면 다시 찾을 일이 없다.
   */
  route: Route;
  /** TAGO 원문 노선유형("일반버스" 등). 표시용이며 본선/분선 판정에는 쓰지 않는다. */
  routeTp: string;
  /** 우리 DB 기준 본선/분선. 목록을 만드는 시점의 route.name에서 판정한다. */
  category: RouteCategory;
  arrtime?: number;
  arrprevstationcnt?: number;
}

/** TAGO nodeid/routeid("JUB305001094")에서 우리 앱의 brtStdid 숫자만 뽑아낸다. */
export function stripCityPrefix(id: string): string {
  return (id ?? "").replace(/^[A-Za-z]+/, "");
}

/**
 * 우리 DB의 정류장 ID를 TAGO가 아는 형태로 바꾼다.
 *
 * TAGO는 정류장을 "JUB" + 우리 node_id로 부른다(노선ID가 `JUB${route.id}`인
 * 것과 같은 규칙). 그런데 도착정보 조회에 우리 DB 값(예: "305100650")을 그대로
 * 넘기고 있었고, TAGO는 모르는 정류장에 대해 오류 대신 빈 목록을 돌려주기
 * 때문에 "도착 예정 버스가 없다"와 구분이 안 됐다. 실측으로 확인한 차이:
 *
 *   nodeId=305100650      → totalCount 0
 *   nodeId=JUB305100650   → totalCount 5 (165번 333초 후, 7정거장 전)
 *
 * 그래서 도착 시간이 안 뜨거나 "정보 없음"으로 보이는 문제가 있었다.
 * 이미 접두사가 붙은 값이 들어와도 두 번 붙지 않도록 항상 벗겨낸 뒤 붙인다.
 */
export function toTagoNodeId(nodeId: string): string {
  const bare = stripCityPrefix(nodeId);
  return bare ? `JUB${bare}` : "";
}

/**
 * 이 정류장을 경유하는 노선 목록을 반환합니다.
 *
 * 예전에는 TAGO 실시간 도착정보 응답에서 노선 목록을 역으로 추출했습니다.
 * 그 순간 다가오는 버스가 없는 노선(배차간격이 길거나 운행 시간이 아닌
 * 노선)은 응답 자체에 안 잡히므로 목록에서 통째로 빠지는 문제가 있었습니다.
 *
 * 노선-정류장 경유 관계는 정적 캐시(bus_route_stops_cache)에 이미 완전하게
 * 저장돼 있으므로, 목록 자체는 거기서 만들고, 실시간 도착정보는 있으면
 * 붙이는 "보강" 용도로만 사용합니다. 도착정보가 없는 노선도 목록에는 남고
 * 도착 문구만 "도착정보 없음"으로 표시됩니다.
 */
export async function fetchRoutesForStation(nodeId: string): Promise<StationRoute[]> {
  const jeonjuNodeId = stripCityPrefix(nodeId);

  let tagoFailed = false;
  const [staticRoutes, arrivalItems, bisItems] = await Promise.all([
    fetchRoutesForStop(jeonjuNodeId),
    // TAGO는 "JUB" 접두사가 붙은 정류장 ID만 안다(toTagoNodeId 참고).
    getSttnAcctoArvlPrearngeInfoList(toTagoNodeId(nodeId)).catch(() => {
      tagoFailed = true;
      return [];
    }),
    fetchBisArrivals(jeonjuNodeId),
  ]);

  // 도착 목록 두 곳이 모두 실패했으면 "오는 버스 없음"이 아니라 모르는 것이다.
  // 예전에는 빈 목록으로 이어져 연결이 끊겨도 "도착 예정인 버스가 없어요"가 나왔다.
  if (tagoFailed && bisItems === null) throw new Error("도착 정보를 불러오지 못했습니다.");

  // TAGO의 routeid("JUB<brtStdid>")는 접두사만 다를 뿐 우리 앱의
  // route.id(brtStdid)와 같은 숫자를 쓰므로, 접두사를 떼면 정확한 방향의
  // 도착정보만 매칭된다(같은 번호라도 방향이 다르면 routeid도 다름).
  const tagoByRouteId = new Map<string, TagoArrival[]>();
  const routeTpById = new Map<string, string>();
  for (const item of arrivalItems) {
    const routeId = stripCityPrefix(item.routeid ?? "");
    if (!routeId) continue;
    routeTpById.set(routeId, item.routetp ?? "");
    const arrival = parseTagoArrival(item);
    tagoByRouteId.set(routeId, [
      ...(tagoByRouteId.get(routeId) ?? []),
      ...(arrival ? [arrival] : []),
    ]);
  }

  // 도착 목록의 값을 그대로 쓰지 않고 GPS로 본 버스와 맞춰 본다. 도착 목록은
  // 노선상세 화면의 버스 아이콘이 쓰는 GPS 위치와 다른 시스템이라 어긋날 수
  // 있다(정류장 목록엔 "2정거장 전"이라 나온 노선이, 상세로 들어가면 이미 그
  // 정류장을 지나 있던 사례). 시간을 정하는 규칙은 홈 즐겨찾기 카드와 같은
  // 함수(resolveArrival)다. 한쪽만 다르게 하면 같은 버스가 화면마다 다른
  // 시간을 보여준다. 한 노선의 검증이 실패해도 다른 노선에는 영향이 없어야
  // 하므로 allSettled로 묶는다.
  const liveRoutes = staticRoutes.filter(
    (route) => tagoByRouteId.has(route.id) || bisItems?.some((b) => b.routeId === route.id),
  );
  const resolved = await Promise.allSettled(
    liveRoutes.map(async (route) => ({
      routeId: route.id,
      arrival: resolveArrival(
        await findNearestApproachingBus(route, jeonjuNodeId),
        bisItems?.filter((b) => b.routeId === route.id) ?? null,
        tagoByRouteId.get(route.id) ?? [],
      ),
    })),
  );

  const arrivalByRouteId = new Map(
    resolved.flatMap((result) =>
      result.status === "fulfilled" && result.value.arrival
        ? [[result.value.routeId, result.value.arrival] as const]
        : [],
    ),
  );

  return staticRoutes.map((route) => {
    const live = arrivalByRouteId.get(route.id);
    return {
      routeId: `JUB${route.id}`,
      routeNo: route.number,
      route,
      routeTp: routeTpById.get(route.id) ?? "",
      category: getRouteCategory(route.name),
      // 화면은 초 단위 값을 받아 다시 분으로 내린다.
      arrtime: live?.minutes != null ? live.minutes * 60 : undefined,
      arrprevstationcnt: live?.stopsAway ?? undefined,
    };
  });
}
