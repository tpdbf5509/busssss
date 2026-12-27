import { getFollowingStops, getRoutePassesForNodes } from "@/api/jeonju";
import { stripCityPrefix } from "@/services/stationService";

/**
 * 정류장의 다음 정류장 이름.
 *
 * 전주 정류장 2,589개는 이름 1,100여 개를 길 양쪽이 나눠 쓴다. 번호만으로는 어느 쪽인지
 * 알 수 없어서, 정류장 표지판처럼 "다음 ○○"를 함께 보여 준다.
 *
 * 노선마다 다음 정류장이 다를 수 있어 세 노선까지 보고 가장 많은 것을 쓴다. 검색 한 번에
 * 요청은 두 번(지나는 노선, 그 다음 정류장)이고 결과는 앱을 닫을 때까지 저장한다. 정적
 * 데이터라 실시간 API는 부르지 않는다.
 */
const ROUTES_PER_STOP = 3;

/** null이면 확인했지만 다음 정류장이 없음(종점). */
const cache = new Map<string, string | null>();

export async function fetchNextStopNames(nodeIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(nodeIds.map(stripCityPrefix).filter(Boolean))];
  const missing = ids.filter((id) => !cache.has(id));

  if (missing.length > 0) {
    const passes = await getRoutePassesForNodes(missing);
    const picked = missing.flatMap((id) =>
      passes.filter((p) => p.nodeId === id).slice(0, ROUTES_PER_STOP),
    );
    const following = await getFollowingStops(picked);

    for (const id of missing) {
      const counts = new Map<string, number>();
      for (const pass of picked.filter((p) => p.nodeId === id)) {
        // 순번에 구멍이 있어(stopPosition 참고) 바로 뒤 번호가 아니라 뒤에서 가장 가까운 것을 쓴다.
        const next = following
          .filter((s) => s.routeId === pass.routeId && s.order > pass.order)
          .sort((a, b) => a.order - b.order)[0];
        if (next) counts.set(next.name, (counts.get(next.name) ?? 0) + 1);
      }
      const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      cache.set(id, best?.[0] ?? null);
    }
  }

  const names = new Map<string, string>();
  for (const id of nodeIds) {
    const name = cache.get(stripCityPrefix(id));
    if (name) names.set(id, name);
  }
  return names;
}

export function clearNextStopCache() {
  cache.clear();
}
