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

const ARRIVALS_TTL_MS = 8_000;
const ARRIVALS_TIMEOUT_MS = 8_000;
const arrivalsCache = new Map<string, { body: string; expiresAt: number }>();
const arrivalsInFlight = new Map<string, Promise<string>>();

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
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ARRIVALS_TIMEOUT_MS);
  try {
    const res = await fetch("https://its.jeonju.go.kr/bis/selectBisArriveList.do", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: `locale=ko-kr&nodeId=${encodeURIComponent(nodeId)}`,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`BIS API 오류 (HTTP ${res.status})`);

    const json: { arrivalList?: BisArriveRow[] } = await res.json();
    if (!Array.isArray(json.arrivalList)) throw new Error("BIS 도착 정보 형식이 다릅니다.");

    const body = JSON.stringify({
      arrivals: json.arrivalList.map((row) => ({
        routeId: String(row.BRT_STDID ?? ""),
        minutes: Number(row.R_TIME),
        stopsAway: Number(row.R_STOP),
        vehicleNo: String(row.BID_NO ?? "").trim(),
      })),
    });
    arrivalsCache.set(nodeId, { body, expiresAt: Date.now() + ARRIVALS_TTL_MS });
    return body;
  } finally {
    clearTimeout(timeout);
  }
}

async function arrivalsResponse(nodeId: string): Promise<Response> {
  const headers = { ...corsHeaders, "Content-Type": "application/json" };
  if (!/^\d{1,12}$/.test(nodeId)) {
    return new Response(JSON.stringify({ error: "nodeId는 숫자여야 합니다." }), { status: 400, headers });
  }

  const cached = arrivalsCache.get(nodeId);
  if (cached && cached.expiresAt > Date.now()) {
    return new Response(cached.body, { status: 200, headers });
  }

  let running = arrivalsInFlight.get(nodeId);
  if (!running) {
    running = loadArrivals(nodeId).finally(() => arrivalsInFlight.delete(nodeId));
    arrivalsInFlight.set(nodeId, running);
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
    // nodeId가 있으면 정류장 도착 예정, 없으면 예전처럼 노선 배차시간표.
    const nodeId = url.searchParams.get("nodeId");
    if (nodeId) return await arrivalsResponse(nodeId);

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
