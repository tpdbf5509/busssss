// 전주시 교통정보센터(its.jeonju.go.kr)의 공식 배차시간표 API.
// its.jeonju.go.kr은 CORS를 허용하지 않으므로 Supabase Edge Function 프록시를
// 통해 서버 사이드에서 호출합니다.

import type { BisArrival } from "@/lib/arrivalMatch";

export interface BisTimeInfo {
  times: string[];      // 실제 출발시각 목록 (예: ["05:50", "06:10", ...])
  note: string;         // 참고사항 (예: "06:00 전북은행본점 출발 / ...")
  satSkip: string;      // 토요일 감회운행(미운행) 시각
  holidaySkip: string;  // 일요일(공휴일) 감회운행(미운행) 시각
}

export async function fetchBisTimeInfo(routeId: string): Promise<BisTimeInfo | null> {
  if (!routeId) return null;

  try {
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
    const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) return null;

    const url = `${supabaseUrl}/functions/v1/bis-proxy?routeId=${encodeURIComponent(routeId)}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${anonKey}`,
        "Content-Type": "application/json",
      },
    });

    if (!res.ok) return null;

    const json = await res.json();
    const times: string[] = (json.times || []).map((t: string) => t.trim()).filter(Boolean);

    if (times.length === 0) return null;

    return {
      times,
      note: json.note || "",
      satSkip: json.satSkip || "",
      holidaySkip: json.holidaySkip || "",
    };
  } catch {
    return null;
  }
}
/** 실시간 정보를 기다리는 한도. 이 조회가 늦어도 나머지 정보는 보여 줘야 한다. */
const LIVE_TIMEOUT_MS = 4_000;

/** 실시간 정보를 받는다. 실패하면(연결, 시간 초과, 오류 응답) null이다. */
async function fetchLive(query: string): Promise<unknown> {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LIVE_TIMEOUT_MS);
  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/bis-proxy?${query}`, {
      headers: { Authorization: `Bearer ${anonKey}` },
      signal: controller.signal,
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * 정류장 도착 예정 목록(차량번호 포함). TAGO와 달리 30초 안쪽으로 바뀐다.
 * 대략 9정거장 안으로 들어온 버스만 올라온다(실측 2026-12-25).
 *
 * 실패하면 빈 목록이 아니라 null이다. "오는 버스가 없다"와 "모른다"는 다르고,
 * 호출부가 이 둘을 다르게 다룬다(arrivalMatch.resolveArrival).
 */
export async function fetchBisArrivals(nodeId: string): Promise<BisArrival[] | null> {
  if (!nodeId) return null;
  const json = (await fetchLive(`nodeId=${encodeURIComponent(nodeId)}`)) as {
    arrivals?: BisArrival[];
  } | null;
  if (!Array.isArray(json?.arrivals)) return null;
  return json.arrivals.filter(
    (a) => a.routeId && Number.isFinite(a.minutes) && a.minutes >= 0 && Number.isFinite(a.stopsAway),
  );
}

export interface BisBusPosition {
  vehicleNo: string;
  /** 지금 있는 정류장의 순번. bus_route_stops_cache.sequence_no와 같은 체계다. */
  nodeOrder: number;
  lat: number | null;
  lng: number | null;
}

/**
 * 노선의 현재 버스 위치. 운행 중인 버스가 없으면 빈 목록이고, 실패하면
 * null이다. 호출부는 null일 때만 예비 조회로 넘어간다.
 */
export async function fetchBisBusPositions(routeId: string): Promise<BisBusPosition[] | null> {
  if (!routeId) return null;
  const json = (await fetchLive(`positionRouteId=${encodeURIComponent(routeId)}`)) as {
    buses?: BisBusPosition[];
  } | null;
  if (!Array.isArray(json?.buses)) return null;
  return json.buses.filter((b) => b.vehicleNo && Number.isFinite(b.nodeOrder) && b.nodeOrder > 0);
}
