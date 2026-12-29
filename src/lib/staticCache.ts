/**
 * 잘 바뀌지 않는 데이터(노선 목록, 노선별 정류장 목록)를 폰에 잠시 저장한다.
 *
 * 왜 필요한가(2026-12-28 속도 조사). 앱을 열 때마다 노선 454개(약 260KB)를 받은 뒤에야
 * 홈이 도착 조회를 시작했다. 데이터 서버는 싱가포르에 있어 한국에서는 이 왕복이
 * 길다. 도착 시간, 버스 위치 같은 실시간 값은 저장하지 않는다(CLAUDE.md 4장).
 *
 * 저장소를 쓸 수 없거나(사생활 보호 모드, 용량 초과) 값이 이상하면 없는 것으로
 * 보고 평소처럼 서버에서 받는다.
 */

/** 이 시간이 지난 저장값은 쓰지 않는다. 노선 데이터는 하루 한 번쯤만 바뀐다. */
export const STATIC_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export const ROUTES_STORAGE_KEY = "busssss_routes_v1";
export const STOPS_STORAGE_KEY = "busssss_route_stops_v1";

/** 정류장 목록을 저장해 둘 노선 수. 오래된 것부터 버린다. */
const MAX_STORED_STOP_LISTS = 12;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readJson(key: string): unknown {
  try {
    const raw = storage()?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    storage()?.setItem(key, JSON.stringify(value));
  } catch {
    // 용량이 부족하면 저장하지 않는다. 다음에도 서버에서 받을 뿐이다.
  }
}

function isFresh(at: unknown, now: number): at is number {
  return typeof at === "number" && now - at >= 0 && now - at < STATIC_CACHE_MAX_AGE_MS;
}

/** 오늘 저장한 노선 목록. 없거나 오래됐으면 null. `isItem`은 각 항목이 쓸 만한 모양인지 가린다. */
export function readStoredRoutes<T>(isItem: (item: unknown) => item is T, now = Date.now()): T[] | null {
  const stored = readJson(ROUTES_STORAGE_KEY) as { at?: unknown; routes?: unknown } | null;
  if (!stored || !isFresh(stored.at, now) || !Array.isArray(stored.routes)) return null;
  if (stored.routes.length === 0 || !stored.routes.every(isItem)) return null;
  return stored.routes as T[];
}

export function writeStoredRoutes<T>(routes: T[], now = Date.now()): void {
  if (routes.length === 0) return;
  writeJson(ROUTES_STORAGE_KEY, { at: now, routes });
}

type StoredStopLists<S> = Record<string, { at: number; stops: S[] }>;

function readStopLists<S>(now: number): StoredStopLists<S> {
  const stored = readJson(STOPS_STORAGE_KEY);
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
  const lists: StoredStopLists<S> = {};
  for (const [key, entry] of Object.entries(stored as Record<string, unknown>)) {
    const e = entry as { at?: unknown; stops?: unknown } | null;
    if (e && isFresh(e.at, now) && Array.isArray(e.stops) && e.stops.length > 0) {
      lists[key] = { at: e.at, stops: e.stops as S[] };
    }
  }
  return lists;
}

/** 저장해 둔 노선의 정류장 목록. 없거나 오래됐으면 null. */
export function readStoredStops<S>(
  key: string,
  isItem: (item: unknown) => item is S,
  now = Date.now(),
): S[] | null {
  const entry = readStopLists<S>(now)[key];
  return entry && entry.stops.every(isItem) ? entry.stops : null;
}

export function writeStoredStops<S>(key: string, stops: S[], now = Date.now()): void {
  if (stops.length === 0) return;
  const lists = readStopLists<S>(now);
  lists[key] = { at: now, stops };
  const newest = Object.entries(lists)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX_STORED_STOP_LISTS);
  writeJson(STOPS_STORAGE_KEY, Object.fromEntries(newest));
}
