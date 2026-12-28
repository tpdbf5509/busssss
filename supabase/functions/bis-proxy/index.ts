import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

interface BisResponse {
  timeList?: string[];
  result?: {
    BRT_TEXT?: string;
    SAT_NLIST?: string;
    HOLI_NLIST?: string;
  };
}

interface BisArriveRow {
  BRT_STDID?: number | string;
  R_TIME?: number | string;
  R_STOP?: number | string;
  BID_NO?: string;
}

interface BisBusPositionRow {
  PLATE_NO?: string;
  CURRENT_NODE_ORD?: number | string;
  LAT?: number;
  LNG?: number;
}

const ARRIVALS_TTL_MS = 8_000;
const POSITIONS_TTL_MS = 5_000;
const LIVE_TIMEOUT_MS = 8_000;
/** 실시간 응답 저장. 키는 "arrivals:정류장" 또는 "positions:노선"이다. */
const liveCache = new Map<string, { body: string; expiresAt: number }>();
const liveInFlight = new Map<string, Promise<string>>();

/** 교통정보센터 실시간 주소를 부른다. 실패하면 던진다. */
async function postBis<T>(path: string, form: string): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LIVE_TIMEOUT_MS);
  try {
    const res = await fetch(`https://its.jeonju.go.kr/bis/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: `locale=ko-kr&${form}`,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`BIS API 오류 (HTTP ${res.status})`);
    return await res.json();
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * 정류장 도착 예정 목록 (전주시 교통정보센터 화면이 쓰는 것과 같은 주소).
 *
 * TAGO 도착 정보는 몇 분씩 같은 값에 멈춰 있을 때가 있어(실측 2026-12-25,
 * CLAUDE.md 4장) 실제보다 늦게 보인다. 이 목록은 버스마다 차량번호가 있어서
 * 앱이 GPS로 본 버스와 같은 차량인지 확인할 수 있다.
 * 실패하면 예전 값을 돌려주지 않고 오류로 끝낸다. 도착 시간은 오래된 값이
 * 없는 값보다 나쁘다.
 */
async function loadArrivals(nodeId: string): Promise<string> {
  const json = await postBis<{ arrivalList?: BisArriveRow[] }>(
    "selectBisArriveList.do",
    `nodeId=${encodeURIComponent(nodeId)}`,
  );
  if (!Array.isArray(json.arrivalList)) throw new Error("BIS 도착 정보 형식이 다릅니다.");

  return JSON.stringify({
    arrivals: json.arrivalList.map((row) => ({
      routeId: String(row.BRT_STDID ?? ""),
      minutes: Number(row.R_TIME),
      stopsAway: Number(row.R_STOP),
      vehicleNo: String(row.BID_NO ?? "").trim(),
    })),
  });
}

/**
 * 노선의 버스 위치 (교통정보센터 "실시간 버스위치" 팝업이 쓰는 주소).
 *
 * jeonju-proxy가 쓰는 공공데이터포털 API는 하루 약 1,000번까지만 받아 준다.
 * 다 쓰면 자정까지 모든 노선의 위치가 끊긴다(실측 2026-12-27). 이 주소는
 * 인증키가 없어 그 한도와 무관하다.
 *
 * 순번은 LATEST_STOP_ORD가 아니라 CURRENT_NODE_ORD를 준다. 앞의 것은 1부터
 * 빈틈없이 센 값이고, 뒤의 것이 bus_route_stops_cache.sequence_no와 같다.
 */
async function loadPositions(routeId: string): Promise<string> {
  const json = await postBis<{ busPosList?: BisBusPositionRow[] }>(
    "selectBisRouteLocationList.do",
    `routeId=${encodeURIComponent(routeId)}`,
  );
  if (!Array.isArray(json.busPosList)) throw new Error("BIS 버스 위치 형식이 다릅니다.");

  return JSON.stringify({
    buses: json.busPosList.map((row) => ({
      vehicleNo: String(row.PLATE_NO ?? "").trim(),
      nodeOrder: Number(row.CURRENT_NODE_ORD),
      lat: row.LAT ?? null,
      lng: row.LNG ?? null,
    })),
  });
}

/** 저장값이 있으면 그것을, 없으면 한 번만 불러 돌려준다(동시 요청은 합친다). */
async function liveResponse(
  kind: "arrivals" | "positions",
  id: string,
  load: (id: string) => Promise<string>,
  ttlMs: number,
): Promise<Response> {
  const headers = { ...corsHeaders, "Content-Type": "application/json" };
  if (!/^\d{1,12}$/.test(id)) {
    return new Response(JSON.stringify({ error: "ID는 숫자여야 합니다." }), { status: 400, headers });
  }

  const key = `${kind}:${id}`;
  const cached = liveCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return new Response(cached.body, { status: 200, headers });
  }

  let running = liveInFlight.get(key);
  if (!running) {
    running = load(id)
      .then((body) => {
        liveCache.set(key, { body, expiresAt: Date.now() + ttlMs });
        return body;
      })
      .finally(() => liveInFlight.delete(key));
    liveInFlight.set(key, running);
  }

  try {
    return new Response(await running, { status: 200, headers });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "알 수 없는 오류" }),
      { status: 502, headers },
    );
  }
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    // nodeId는 정류장 도착 예정, positionRouteId는 노선의 버스 위치,
    // routeId는 노선 배차시간표.
    const nodeId = url.searchParams.get("nodeId");
    if (nodeId) return await liveResponse("arrivals", nodeId, loadArrivals, ARRIVALS_TTL_MS);

    const positionRouteId = url.searchParams.get("positionRouteId");
    if (positionRouteId) {
      return await liveResponse("positions", positionRouteId, loadPositions, POSITIONS_TTL_MS);
    }

    const routeId = url.searchParams.get("routeId");

    if (!routeId) {
      return new Response(
        JSON.stringify({ error: "routeId 파라미터가 필요합니다." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const apiRes = await fetch(
      "https://its.jeonju.go.kr/bis/selectBisRouteTimeInfo.do",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        },
        body: `locale=ko-kr&routeId=${encodeURIComponent(routeId)}`,
      }
    );

    if (!apiRes.ok) {
      return new Response(
        JSON.stringify({ error: `BIS API 오류 (HTTP ${apiRes.status})` }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const json: BisResponse = await apiRes.json();
    const times: string[] = (json.timeList || [])
      .map((t: string) => t.trim())
      .filter(Boolean);

    const d = json.result || {};

    return new Response(
      JSON.stringify({
        times,
        note: d.BRT_TEXT || "",
        satSkip: d.SAT_NLIST || "",
        holidaySkip: d.HOLI_NLIST || "",
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "알 수 없는 오류" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
