import {
  getRoutes as fetchRoutesRaw,
  getRouteStops as fetchStopsRaw,
  getRouteIdsForStop,
  type RawRouteField,
} from "@/api/jeonju";
import type { Route, BusStop } from "@/types/route";
import {
  readStoredRoutes,
  readStoredStops,
  writeStoredRoutes,
  writeStoredStops,
} from "@/lib/staticCache";

function formatTime(raw?: string): string {
  if (!raw) return "-";
  const padded = raw.padStart(4, "0");
  return `${padded.slice(0, 2)}:${padded.slice(2, 4)}`;
}

function firstValue(item: Record<string, string>, keys: string[]): string {
  const entries = Object.entries(item);
  for (const key of keys) {
    const exact = item[key];
    if (exact !== undefined && exact !== null && String(exact).trim() !== "") {
      return String(exact).trim();
    }

    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    const matched = entries.find(([actualKey, value]) => {
      const actual = actualKey.toLowerCase().replace(/[^a-z0-9]/g, "");
      return (
        actual === normalizedKey &&
        value !== undefined &&
        value !== null &&
        String(value).trim() !== ""
      );
    });
    if (matched) return String(matched[1]).trim();
  }
  return "";
}

function formatRouteNumber(raw: RawRouteField): string {
  // 중요: 표시용 노선번호는 brt_id가 아니라 DB에 저장된 brt_no를 우선 사용합니다.
  // brt_id는 전주시 내부 노선 식별자이므로 화면에 그대로 표시하면 안 됩니다.
  const routeNumber = firstValue(raw, ["brtNo", "brt_no"]);
  const id = firstValue(raw, ["brtId", "brt_id"]) || routeNumber || "";

  const candidates = [
    firstValue(raw, ["brtClass", "brt_class"]),
    firstValue(raw, ["brtSubid", "brt_subid", "brtSubId"]),
  ];
  const branch = candidates.find((v) => v && v !== "0" && /^\d+$/.test(v));

  if (routeNumber) {
    // bus_routes_master의 route_no("103-1"처럼 분기 번호가 이미 포함된 값)를
    // 쓸 때는 brtClass를 또 붙이면 "103-1-1"처럼 중복된다. routeNumber에
    // 이미 "-숫자" 형태의 분기 표기가 있으면 다시 붙이지 않는다.
    const hasBranchSuffix = /-\d+$/.test(routeNumber);
    return !hasBranchSuffix && branch ? `${routeNumber}-${branch}` : routeNumber;
  }

  if (branch) return `${id}-${branch}`;
  return id;
}

function mapToRoute(raw: RawRouteField): Route {
  const displayNumber = formatRouteNumber(raw);
  // bus_routes_master.category가 본선/분선의 정답이다. 값이 없는(마스터에
  // 없고 cache에만 있는) 노선은 기존 기본값과 같게 본선으로 둔다.
  const category = firstValue(raw, ["category"]);
  const typeLabel = category === "분선" ? "분선" : "본선";

  return {
    id: firstValue(raw, ["brtStdid", "brt_stdid", "brtStdId"]) || "",
    number: displayNumber,
    rawNumber: firstValue(raw, ["brtNo", "brt_no", "brtId", "brt_id"]) || "",
    class: firstValue(raw, ["brtClass", "brt_class"]) || "",
    subId: firstValue(raw, ["brtSubid", "brt_subid", "brtSubId"]) || "",
    name: `${typeLabel}${displayNumber}`,
    start:
      firstValue(raw, [
        "brtSname",
        "brtStartNm",
        "brt_start_nm",
        "start_name",
        "startName",
        "start",
      ]) || "",
    end:
      firstValue(raw, [
        "brtEname",
        "brtEndNm",
        "brt_end_nm",
        "end_name",
        "endName",
        "end",
      ]) || "",
    firstBus: formatTime(firstValue(raw, ["brtFirsttime", "brt_firsttime", "firstTime"])),
    lastBus: formatTime(firstValue(raw, ["brtLasttime", "brt_lasttime", "lastTime"])),
    interval: (() => {
      const min = firstValue(raw, ["brtMininterval", "brt_mininterval", "minInterval"]);
      const max = firstValue(raw, ["brtMaxinterval", "brt_maxinterval", "maxInterval"]);
      if (!min || !max) return "정보 없음";
      if (min === "0" && max === "0") return "정보 없음";
      return min === max ? `${min}분` : `${min}~${max}분`;
    })(),
    distance: (() => {
      const len = firstValue(raw, ["brtLength", "brt_length", "length"]);
      return len ? `${(Number(len) / 1000).toFixed(1)}km` : "-";
    })(),
  };
}

function mapToBusStop(raw: RawRouteField, index: number): BusStop {
  const id =
    firstValue(raw, [
      "stopStandardid",
      "stopstandardid",
      "stopId",
      "stopid",
      "nodeid",
      "nodeId",
      "bnodeId",
      "bnodeid",
      "node_id",
    ]) || String(index);

  const name =
    firstValue(raw, [
      "stopKname",
      "stopkname",
      "nodenm",
      "nodeNm",
      "nodeName",
      "node_name",
      "stopName",
      "stopname",
      "stationName",
    ]) || "";

  const orderRaw = firstValue(raw, [
    "brnSeqno",
    "brnseqno",
    "brsSeqno",
    "brsseqno",
    "seq",
    "ord",
    "sequence_no",
    "sequenceNo",
    "nodeord",
    "nodeOrder",
  ]);
  const order = Number(orderRaw) || index + 1;

  return { id, name, order };
}

// Supabase를 정적 노선 데이터의 단일 소스로 사용합니다.
// 예전에는 폰에 저장하지 않아 DB 변경이 바로 반영됐지만, 앱을 열 때마다 노선 454개를
// 받고 나서야 홈이 도착 조회를 시작해 느렸다(2026-12-28 속도 조사). 이제 노선 목록과
// 노선별 정류장 목록은 폰에 하루(lib/staticCache) 저장한다. 노선 데이터가 DB에서
// 바뀌어도 최대 하루 늦게 반영된다. 도착·위치 같은 실시간 값은 저장하지 않는다.
let routesCache: Route[] | null = null;
let routesPromise: Promise<Route[]> | null = null;
const stopsCache = new Map<string, BusStop[]>();
/** 같은 노선의 정류장 목록을 동시에 두 번 받지 않게 한다(버스 위치와 도착 조회가 함께 부른다). */
const stopsInFlight = new Map<string, Promise<BusStop[]>>();

function isStoredRoute(item: unknown): item is Route {
  const r = item as Partial<Record<keyof Route, unknown>> | null;
  return (
    !!r &&
    typeof r === "object" &&
    typeof r.id === "string" &&
    r.id !== "" &&
    typeof r.number === "string" &&
    typeof r.start === "string" &&
    typeof r.end === "string"
  );
}

function isStoredStop(item: unknown): item is BusStop {
  const s = item as Partial<Record<keyof BusStop, unknown>> | null;
  return (
    !!s &&
    typeof s === "object" &&
    typeof s.id === "string" &&
    typeof s.name === "string" &&
    typeof s.order === "number"
  );
}
/** 정류장 → 지나는 노선 ID. 정류장 화면이 20초마다 갱신해도 DB는 한 번만 읽는다. */
const routeIdsByStopCache = new Map<string, string[]>();

export async function fetchAllRoutes(): Promise<Route[]> {
  if (routesCache) return routesCache;

  if (!routesPromise) {
    const stored = readStoredRoutes(isStoredRoute);
    if (stored) {
      routesCache = stored;
      console.log(`[DB] 폰에 저장된 노선 ${stored.length}개 사용`);
      return stored;
    }

    routesPromise = fetchRoutesRaw()
      .then((raw) => {
        const routes = raw
          .filter((r) => firstValue(r, ["brtStdid", "brt_stdid", "brtStdId"]))
          .map(mapToRoute);
        routesCache = routes;
        writeStoredRoutes(routes);
        console.log(`[DB] Supabase에서 노선 ${routes.length}개 로드`);
        return routes;
      })
      .catch((err) => {
        routesPromise = null;
        console.error("[DB] 노선 조회 실패:", err.message);
        throw err;
      });
  }

  return routesPromise;
}

/**
 * 이 정류장을 지나는 모든 노선을 정적 캐시에서 조회합니다(실시간 API 미사용).
 * nodeId는 전주시 표준 노드ID(bus_route_stops_cache.node_id)와 같은 숫자
 * 스킴이어야 합니다. TAGO의 nodeid("JUB..." 접두사)를 넘길 경우 호출부에서
 * 접두사를 제거해서 넘겨야 합니다.
 */
export async function fetchRoutesForStop(nodeId: string): Promise<Route[]> {
  if (!nodeId) return [];

  const cachedIds = routeIdsByStopCache.get(nodeId);
  const [routeIds, allRoutes] = await Promise.all([
    cachedIds ?? getRouteIdsForStop(nodeId),
    fetchAllRoutes(),
  ]);
  // 빈 목록은 저장하지 않는다. DB가 채워지는 중이었을 수 있다.
  if (routeIds.length > 0) routeIdsByStopCache.set(nodeId, routeIds);

  const idSet = new Set(routeIds);
  return allRoutes
    .filter((route) => idSet.has(route.id))
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
}

/**
 * 전주시 GW가 내려주는 brtStdid가 실제 방향과 어긋나는 노선의 예외 표.
 * 실시간 위치 조회뿐 아니라 정류장(실제 노선) 조회에도 동일하게 적용합니다.
 * 키: "노선번호|기점|종점"
 *
 * 지금은 비어 있다. 전에는 "104|송천동종점|평화동종점" → "305001095" 항목이
 * 있었는데, 우리 DB의 그 노선 route.id가 이미 305001095라 같은 값을 돌려주는
 * 무의미한 항목이었다(DB가 그 사이 정정된 것으로 보인다). 남겨두면 "GW와
 * 노선 ID 체계가 어긋난다"는 오해를 부르므로 비운다 — 실제로 그렇게 오해해
 * 엉뚱한 원인을 한참 뒤진 적이 있다.
 *
 * 어긋나지 않는다는 건 실측으로 확인했다. 우리 노선 454개의 route.id를 전부
 * GW에 넣어 조회한 결과, 하나도 빠짐없이 그 노선의 정류장 목록을 정상적으로
 * 돌려줬다(모르는 ID 0건). 즉 우리 route.id는 GW가 그대로 아는 값이다.
 *
 * 표 자체는 남겨둔다. 나중에 진짜 어긋나는 노선이 발견되면 여기 한 줄만
 * 추가하면 되고, 호출부(resolveJeonjuBrtStdid)는 그대로 두면 된다.
 */
const BRT_STDID_OVERRIDES: Record<string, string> = {};

function normalizeName(value: string): string {
  return (value ?? "").replace(/\s+/g, "").trim();
}

/** 방향에 맞는 전주시 brtStdid를 반환합니다. */
export function resolveJeonjuBrtStdid(route: Pick<Route, "id" | "number" | "start" | "end">): string {
  const key = `${route.number}|${normalizeName(route.start)}|${normalizeName(route.end)}`;
  return BRT_STDID_OVERRIDES[key] ?? route.id;
}

/**
 * 노선 경유 정류장 목록을 조회합니다.
 * Route 객체를 넘기면 방향별 brtStdid 보정이 적용됩니다.
 */
export async function fetchStopsForRoute(
  routeOrId: string | Pick<Route, "id" | "number" | "start" | "end">,
): Promise<BusStop[]> {
  let routeId: string;
  if (typeof routeOrId === "string") {
    // 방향 보정(BRT_STDID_OVERRIDES)을 적용하려면 노선 정보가 필요하다.
    // 예전에는 메모리 캐시만 봤는데, 앱 시작 직후 즐겨찾기 자동 보정처럼
    // fetchAllRoutes()가 끝나기 전에 이 함수를 부르는 경로에서는 캐시가 비어
    // 있어 보정이 통째로 빠졌다(104번이 반대 방향 정류장 목록을 받는 문제).
    // 캐시가 없으면 노선 목록을 기다렸다 쓰되, 조회가 실패하면 보정 없이
    // 진행해 기존 동작을 유지한다.
    const routes = routesCache ?? (await fetchAllRoutes().catch(() => null));
    const fromCache = routes?.find((r) => r.id === routeOrId);
    routeId = fromCache ? resolveJeonjuBrtStdid(fromCache) : routeOrId;
  } else {
    routeId = resolveJeonjuBrtStdid(routeOrId);
  }

  const cacheKey =
    typeof routeOrId === "string"
      ? `${routeOrId}|${routeId}`
      : `${routeOrId.number}|${normalizeName(routeOrId.start)}|${normalizeName(routeOrId.end)}|${routeId}`;

  const cached = stopsCache.get(cacheKey);
  if (cached) return cached;

  const stored = readStoredStops(cacheKey, isStoredStop);
  if (stored) {
    stopsCache.set(cacheKey, stored);
    return stored;
  }

  const running = stopsInFlight.get(cacheKey);
  if (running) return running;

  const request = fetchStopsRaw(routeId)
    .then((raw) => {
      const stops = raw
        .map((s, index) => mapToBusStop(s, index))
        .filter((s) => s.name || s.id)
        .sort((a, b) => a.order - b.order);

      if (stops.length > 0) {
        stopsCache.set(cacheKey, stops);
        writeStoredStops(cacheKey, stops);
      }
      return stops;
    })
    .finally(() => {
      stopsInFlight.delete(cacheKey);
    });
  stopsInFlight.set(cacheKey, request);
  return request;
}

export function clearRouteCache() {
  routesCache = null;
  routesPromise = null;
  stopsCache.clear();
  stopsInFlight.clear();
  console.log("[DB] 메모리 노선 캐시 삭제됨");
}