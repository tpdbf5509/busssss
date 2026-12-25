import { useState, useMemo, useEffect, useRef } from "react";
import { Search, X, Star, Bus as BusIcon, Navigation, Clock, Calendar, ChevronDown } from "lucide-react";
import { useAsync } from "@/hooks/useAsync";
import { useBusLocations } from "@/hooks/useBusLocations";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { isArrivalStale } from "@/lib/arrivalFreshness";
import { useApp } from "@/store/appContext";
import { fetchAllRoutes, fetchStopsForRoute, fetchRoutesForStop } from "@/services/routeService";
import { fetchBisTimeInfo, type BisTimeInfo } from "@/api/jeonjuBis";
import type { Route, BusStop } from "@/types/route";
import type { Favorite } from "@/types";
import { LoadingSkeleton, ErrorState, EmptyState, ReliabilityTag, BackButton, SegmentPill, TAB_TITLE_CLASS } from "@/components/ui";
import { AppHeader } from "@/components/AppHeader";
import { Overlay } from "@/components/Overlay";
import { ScreenStack } from "@/components/ScreenStack";
import { LongList } from "@/components/LongList";
import type { ReliabilityState } from "@/lib/reliability";
import { arrivalMinutesFromSeconds } from "@/lib/formatArrival";
import { showToast } from "@/lib/toastStore";
import type { Station } from "@/types/route";
import { MapPin } from "lucide-react";
import { resolveRouteId } from "@/services/arrivalService";
import { searchStations, fetchRoutesForStation, stripCityPrefix, type StationRoute } from "@/services/stationService";
import { parseInterval, parseTimeToMinutes } from "@/lib/interval";
import { getRouteCategory, isMainRoute } from "@/lib/routeCategory";
import { resolveBusStopIndex } from "@/lib/stopPosition";

/**
 * 이 즐겨찾기가 "바로 이 정류장"인지 판정한다.
 *
 * 정류장명으로 비교하면 안 된다. 한 노선 안에 같은 이름의 서로 다른
 * 정류장(다른 node_id)을 갖는 노선이 운영 DB 기준 454개 중 142개(31%,
 * 524개 이름 그룹 / 1,050개 정류장)나 된다. 예로 10번은 "추동"이 순번
 * 12(305100174)와 13(305100173)에 따로 있는데, 이름만 비교하면 둘이 같은
 * 정류장이 돼 한쪽을 즐겨찾기하면 양쪽 별이 같이 켜지고, 다른 쪽을 누르면
 * 추가가 아니라 기존 즐겨찾기가 삭제돼 둘을 동시에 담을 방법이 없었다.
 * 정류장 상세 화면도 같은 문제였다 — 도시 전체 정류장 2,587개 중
 * 2,288개(88%)가 다른 정류장과 이름을 공유한다.
 *
 * nodeId는 (노선, 정류장) 조합에서 중복이 0건이라 안전한 키다. 저장되는
 * 즐겨찾기는 이미 nodeId까지 갖고 있었고 비교만 이름으로 하고 있었다.
 *
 * tagoNodeId가 없는 건 이 필드가 생기기 전에 저장된 옛 즐겨찾기뿐이라,
 * 그 경우에만 예전처럼 이름으로 비교한다.
 */
function isSameStop(favorite: Favorite, nodeId: string, stopName: string): boolean {
  return favorite.tagoNodeId
    ? favorite.tagoNodeId === nodeId
    : favorite.stopName === stopName;
}

export function BusScreen({
  initialRouteId,
  onConsumeInitialRoute,
  initialStation,
  onConsumeInitialStation,
}: {
  initialRouteId?: string;
  onConsumeInitialRoute?: () => void;
  initialStation?: { id: string; name: string; arsId?: string };
  onConsumeInitialStation?: () => void;
} = {}) {
  const [query, setQuery] = useState("");
  const [selectedRoute, setSelectedRoute] = useState<Route | null>(null);
  const [selectedStation, setSelectedStation] = useState<Station | null>(null);
  /* 홈·딥링크가 고른 노선이나 정류장으로 바로 열린 화면인지. 이때는 버스 탭 자체가 미끄러져
     들어오는 중이라, 안에서 또 움직이면 두 번 겹쳐 보인다. 사용자가 이 화면 안에서 움직이면
     꺼진다. */
  const [openedFromOutside, setOpenedFromOutside] = useState(false);
  const { state, dispatch } = useApp();
  

  const [stations, setStations] = useState<Station[]>([]);
  const [stationStatus, setStationStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  /* 예전에는 홈 빠른 실행 "정류장 검색"으로 들어오면 처음 값부터 정류장 칸으로
     열었다(initialSearchTab). 빠른 실행을 지우며 그 값도 걷어, 이제는 노선 칸으로
     시작한다. 정류장 칸 전환과 정류장 상세 바로 열기(아래 initialStation effect가
     정류장 칸으로 바꿈)는 그대로다. */
  const [searchTab, setSearchTab] = useState<"route" | "station">("route");

  const { data: routes, status, retry } = useAsync(() => fetchAllRoutes(), []);

  // onConsumeInitialRoute/onConsumeInitialStation은 App.tsx에서 매 렌더마다 새로
  // 만들어지는 인라인 함수라, 이걸 그대로 deps에 넣으면 부모가 리렌더될 때마다
  // (예: 검색어 입력) 이 effect가 다시 실행돼 사용자가 고른 노선/정류장을 되돌려버린다.
  // ref로 최신 콜백만 붙잡아서 deps 경고 없이 안전하게 최신 함수를 호출한다.
  const onConsumeInitialRouteRef = useRef(onConsumeInitialRoute);
  onConsumeInitialRouteRef.current = onConsumeInitialRoute;
  const onConsumeInitialStationRef = useRef(onConsumeInitialStation);
  onConsumeInitialStationRef.current = onConsumeInitialStation;

  /* 최근 본 노선 기록.
     setSelectedRoute를 부르는 곳이 검색 결과 클릭, 정류장 상세에서 노선
     선택, 홈 딥링크로 흩어져 있어서, 호출 지점마다 dispatch를 넣으면 새
     경로가 생길 때 빠뜨리기 쉽다. 선택된 노선이 바뀌는 순간을 한 곳에서
     보고 기록한다. */
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  useEffect(() => {
    if (!selectedRoute) return;
    dispatchRef.current({
      type: "ADD_RECENT_ROUTE",
      route: {
        id: selectedRoute.id,
        number: selectedRoute.number,
        start: selectedRoute.start ?? "",
        end: selectedRoute.end ?? "",
      },
    });
  }, [selectedRoute]);

  useEffect(() => {
    if (!initialRouteId || !routes) return;
    const target = routes.find((r) => r.id === initialRouteId);
    if (target) {
      setOpenedFromOutside(true);
      setSelectedRoute(target);
    }
    onConsumeInitialRouteRef.current?.();
  }, [initialRouteId, routes]);
    // 홈 정류장 즐겨찾기 → 정류장 상세로 바로 이동
    useEffect(() => {
      if (!initialStation?.id) return;
      setSearchTab("station");
      setOpenedFromOutside(true);
      setSelectedRoute(null);
      setSelectedStation({
        id: initialStation.id,
        name: initialStation.name,
        arsId: initialStation.arsId ?? "",
        lat: null,
        lng: null,
      });
      onConsumeInitialStationRef.current?.();
    }, [initialStation]);
    // 정류장 검색. 검색어가 비어 있으면 전체 정류장 목록을 보여준다 —
    // DB 조회라 TAGO 실시간 검색과 달리 전체 목록을 매번 불러와도 부담이
    // 없다. 검색 탭을 보고 있을 때만 조회한다(노선 탭에서는 불필요).
    useEffect(() => {
      if (searchTab !== "station") return;

      const q = query.trim();
      let cancelled = false;
      setStationStatus("loading");
      const t = setTimeout(
        () => {
          searchStations(q)
            .then((list) => {
              if (cancelled) return;
              setStations(list);
              setStationStatus("success");
            })
            .catch(() => {
              if (cancelled) return;
              setStations([]);
              setStationStatus("error");
            });
        },
        q ? 300 : 0,
      );
      return () => {
        cancelled = true;
        clearTimeout(t);
      };
    }, [query, searchTab]);

  const filtered = useMemo(
    () =>
      routes?.filter(
        (r) =>
          (r.name ?? "").includes(query) ||
          (r.number ?? "").includes(query) ||
          (r.start ?? "").includes(query) ||
          (r.end ?? "").includes(query)
      ),
    [routes, query],
  );
  const isFavorited = (routeId: string) =>
    state.favorites.some((f) => f.type === "route" && f.refId === routeId);

  const toggleFavorite = (route: Route, e: React.MouseEvent) => {
    e.stopPropagation();
    const existing = state.favorites.find(
      (f) => f.type === "route" && f.refId === route.id
    );
    if (existing) {
      dispatch({ type: "REMOVE_FAVORITE", id: existing.id });
      showToast("즐겨찾기에서 삭제했어요");
    } else {
      const favorite: Favorite = {
        id: `fav-route-${route.id}`,
        type: "route",
        name: `${route.number}번`,
        label: route.number,
        refId: route.id,
      };
      dispatch({ type: "ADD_FAVORITE", favorite });
      showToast("즐겨찾기에 추가했어요");
    }
  };
  const isStationFavorited = (stationId: string) =>
  state.favorites.some((f) => f.type === "station" && f.refId === stationId);

const toggleStationFavorite = (station: Station, e: React.MouseEvent) => {
  e.stopPropagation();
  const existing = state.favorites.find(
    (f) => f.type === "station" && f.refId === station.id
  );
  if (existing) {
    dispatch({ type: "REMOVE_FAVORITE", id: existing.id });
    showToast("즐겨찾기에서 삭제했어요");
  } else {
    const favorite: Favorite = {
      id: `fav-station-${station.id}`,
      type: "station",
      name: station.name,
      label: station.arsId || "정류장",
      refId: station.id,
    };
    dispatch({ type: "ADD_FAVORITE", favorite });
    showToast("즐겨찾기에 추가했어요");
  }
};

  const openRoute = (route: Route) => {
    setOpenedFromOutside(false);
    setSelectedRoute(route);
  };
  const openStation = (station: Station) => {
    setOpenedFromOutside(false);
    setSelectedStation(station);
  };

  /* 검색 → 정류장 상세 → 노선 상세 순으로 안쪽 화면이다. 들어가면 오른쪽에서 들어오고
     뒤로 가면 반대로 나간다(ScreenStack). */
  const view = selectedRoute
    ? { screen: `route-${selectedRoute.id}`, order: 2 }
    : selectedStation
      ? { screen: `station-${selectedStation.id}`, order: 1 }
      : { screen: "search", order: 0 };

  const content = selectedRoute ? (
    <RouteDetail
      route={selectedRoute}
      onBack={() => {
        setOpenedFromOutside(false);
        setSelectedRoute(null);
      }}
    />
  ) : selectedStation ? (
    <StationDetail
      station={selectedStation}
      onBack={() => {
        setOpenedFromOutside(false);
        setSelectedStation(null);
      }}
      onSelectRoute={openRoute}
    />
  ) : (
    <div className="h-full flex flex-col overflow-hidden bg-canvas">
            {/* 공통 얇은 헤더(DESIGN.md 8장): canvas 바탕, 제목 줄은 안전영역 +
                3.5rem(홈 헤더와 같은 높이), 제목은 Title, 아래 1px 선 없음.
                예전에는 흰 바탕 + 아래 선 + 최소 4rem 윗여백(pt-safe-16)이었다.
                전환 알약과 검색창은 제목 줄 아래, 같은 canvas 판 안에 둔다.
                목록은 아래 별도 스크롤 상자라 헤더 밑으로 비쳐 들어오지 않는다. */}
            <header className="bg-canvas px-5 pt-safe-0 pb-4 shrink-0">
              <div className="h-14 flex items-center">
                {/* 제목 높이는 홈 "BUS STOP"과 같다(ui.tsx TAB_TITLE_CLASS). */}
                <h1 className={TAB_TITLE_CLASS}>버스 검색</h1>
              </div>

              {/* 노선/정류장 전환(8장): 바깥 틀과 선택 알약 모두 full 모서리,
                  선택은 흰 알약 + brand 글자. 바깥 틀이 canvas면 헤더 바탕과
                  같아져 보이지 않아 line 회색으로 깐다. 고르지 않은 쪽 글자는
                  ink다 — muted는 line 위 3.4:1이라 글자 대비가 모자라다.
                  위 mt-2: 제목을 홈 높이로 내리면서(TAB_TITLE_CLASS) 제목과 이 알약
                  사이가 7px로 좁아졌다. 홈 히어로·마이 프로필 카드처럼 제목 줄 아래
                  8px을 띄워 제목 아래 간격을 15px로 맞춘다(5단계). */}
              <div className="relative flex bg-line rounded-full p-1 mt-2 mb-3">
                <SegmentPill second={searchTab === "station"} />
                <button
                  onClick={() => {
                    setSearchTab("route");
                    setQuery("");
                  }}
                  /* 흰 알약의 크기는 그대로 두고 세로로만 투명하게 넓혀 누르는
                     영역을 44px 이상으로 만든다. 알약을 키우면 세그먼트 전체와
                     아래 검색 입력이 함께 내려간다. 예전에는 알약을 38px로 보고
                     3px씩 넓혔는데, 실제 알약은 37px(py-2 + 글자 21px)이라 43px에
                     그쳤다(5단계 실측). 4px씩 넓혀 45px(큰 글씨 48px)이다. 바깥 틀
                     안쪽 여백(p-1)과 같은 값이라 틀 밖으로는 나가지 않는다. */
                  className={`relative flex-1 py-2 rounded-full text-body press select-none touch-manipulation before:content-[''] before:absolute before:inset-x-0 before:-inset-y-1 ${
                    searchTab === "route"
                      ? "text-brand font-semibold"
                      : "text-ink"
                  }`}
                >
                  노선
                </button>
                <button
                  onClick={() => {
                    setSearchTab("station");
                    setQuery("");
                  }}
                  /* 흰 알약의 크기는 그대로 두고 세로로만 투명하게 넓혀 누르는
                     영역을 44px 이상으로 만든다. 알약을 키우면 세그먼트 전체와
                     아래 검색 입력이 함께 내려간다. 예전에는 알약을 38px로 보고
                     3px씩 넓혔는데, 실제 알약은 37px(py-2 + 글자 21px)이라 43px에
                     그쳤다(5단계 실측). 4px씩 넓혀 45px(큰 글씨 48px)이다. 바깥 틀
                     안쪽 여백(p-1)과 같은 값이라 틀 밖으로는 나가지 않는다. */
                  className={`relative flex-1 py-2 rounded-full text-body press select-none touch-manipulation before:content-[''] before:absolute before:inset-x-0 before:-inset-y-1 ${
                    searchTab === "station"
                      ? "text-brand font-semibold"
                      : "text-ink"
                  }`}
                >
                  정류장
                </button>
              </div>

              {/* 검색창: canvas 헤더 위라 흰 면 + 1px line 테두리로 띄운다
                  (예전 연회색 면은 흰 헤더 위에서만 보였다). 바로 위 전환
                  알약과 같은 full 모서리다. */}
              <div className="relative">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-faint" aria-hidden="true" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    searchTab === "route"
                      ? "노선번호 또는 기점·종점명"
                      : "정류장명 (예: 전주역, 시청)"
                  }
                  className="w-full pl-10 pr-10 py-3 bg-surface border border-line rounded-full text-base text-ink placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-brand transition-shadow"
                />
                {query && (
                  <button
                    onClick={() => setQuery("")}
                    aria-label="검색어 지우기"
                    /* 아이콘은 16px 그대로. 이미 absolute라 ::before가 이
                       버튼을 기준으로 잡힌다(relative를 더하면 위치가 깨진다). */
                    className="absolute right-4 top-1/2 -translate-y-1/2 before:content-[''] before:absolute before:-inset-3.5"
                  >
                    <X className="w-4 h-4 text-faint" />
                  </button>
                )}
              </div>
              {searchTab === "route" && status === "loading" && (
                <p className="text-caption text-muted mt-2">
                  전주시 노선 데이터를 불러오는 중이에요. 노선이 많아 시간이 걸릴 수 있어요.
                </p>
              )}
            </header>

            {/* 좌우 20px(6장 화면 여백). 아래 pb-5 + App 스크롤 영역이 남기는
                0.5rem = 마지막 카드와 하단 탭 사이 28px(3단계와 같은 값). */}
            <div data-scroll-root className="flex-1 overflow-y-auto overscroll-none px-5 pb-5">
        {searchTab === "route" && (
          <>
            {status === "loading" && (
              /* 결과 목록과 같은 모양(한 판 + 구분선, 같은 행 높이)으로 깔아야
                 값이 들어올 때 목록이 튀지 않는다. */
              <div className="bg-surface rounded-card border border-line overflow-hidden divide-y divide-line">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="min-h-16 px-4 py-3 flex items-center gap-3">
                    <LoadingSkeleton className="w-12 h-9 rounded-tile shrink-0" />
                    <LoadingSkeleton className="h-4 flex-1" />
                  </div>
                ))}
              </div>
            )}
            {status === "error" && <ErrorState onRetry={retry} />}
            {status === "success" && filtered && filtered.length === 0 && (
              <EmptyState
                icon={BusIcon}
                title="검색 결과가 없어요"
                subtitle="다른 노선번호나 기점·종점으로 검색해 보세요"
              />
            )}
            {status === "success" && filtered && filtered.length > 0 && (
              /* 검색 결과는 수백 개를 스크롤하며 비교하는 목록이다. 항목마다
                 테두리 카드를 띄우고 8px씩 벌리면 한 화면에 들어오는 개수가
                 줄고 문서처럼 보인다. 정류장 상세와 같은 문법(한 판 + 구분선)
                 으로 맞춘다 — 홈의 독립 카드는 개수가 적고 각각이 목적지라서
                 다른 문법을 쓴다. */
              <div className="bg-surface rounded-card border border-line overflow-hidden divide-y divide-line">
                <LongList items={filtered}>
                  {(route) => (
                  <div
                    key={`${route.id}-${route.number}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => openRoute(route)}
                    onKeyDown={(e) => e.key === "Enter" && openRoute(route)}
                    className="w-full min-h-16 px-4 py-3 text-left cursor-pointer flex items-center gap-3 select-none touch-manipulation press-row active:bg-canvas"
                  >
                    {/* 검색 결과는 여러 노선을 스크롤하며 비교하는 화면이라
                        한 항목이 차지하는 높이가 중요하다. 배지를 왼쪽으로
                        빼고 번호를 배지 안에 넣어 3단 스택을 2단으로 줄였다.
                        4단계부터 배지는 홈 다른 즐겨찾기(7-5)와 같은 48×36,
                        모서리 12px, 번호만 넣는다. 예전에는 번호 아래에 본선/분선을
                        작게 적었는데, 7-5 배지와 같이 화면 읽기 프로그램용 글자로만
                        남긴다(12장 2단계 리뷰). 둘째 줄 앞에 붙여 보니 배차 정보가
                        잘려서 그렇게 하지 않았다. 번호가 길면 배지가 옆으로
                        늘어난다(번호를 "…"로 자르지 않는다). */}
                    {(() => {
                      const label = getRouteCategory(route.name);
                      const isMain = label === "본선";
                      return (
                        <div
                          className={`min-w-12 h-9 px-1 rounded-tile flex items-center justify-center shrink-0 text-white ${
                            isMain ? "bg-route-main" : "bg-route-branch"
                          }`}
                        >
                          <span className="text-body-strong font-bold tabular-nums whitespace-nowrap">
                            {route.number}
                          </span>
                          <span className="sr-only">{label}</span>
                        </div>
                      );
                    })()}

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 text-body-strong min-w-0">
                        <span className="text-ink truncate">
                          {route.start || "기점 정보 없음"}
                        </span>
                        <span className="text-faint shrink-0" aria-hidden="true">→</span>
                        <span className="text-ink truncate">
                          {route.end || "종점 정보 없음"}
                        </span>
                      </div>
                      <p className="mt-0.5 text-caption text-muted truncate">
                        첫차 {route.firstBus} · 막차 {route.lastBus} · 배차{" "}
                        {route.interval}
                      </p>
                    </div>

                    <button
                      onClick={(e) => toggleFavorite(route, e)}
                      aria-label={isFavorited(route.id) ? "즐겨찾기에서 빼기" : "즐겨찾기에 추가"}
                      /* 별은 행(노선 이동) 안에 있는 다른 동작이라 눌리는 영역이
                         행보다 우선해야 한다. 오른쪽은 판이 overflow-hidden이라
                         12px 밖에 여유가 없어(실측) 8px만 넓히고 모자란 만큼을
                         행 안쪽(왼쪽 12px)으로 가져온다. */
                      className="press relative p-1 -m-1 rounded-full active:bg-canvas shrink-0 before:content-[''] before:absolute before:-inset-y-2.5 before:-left-3 before:-right-2"
                    >
                      <Star
                        className={`w-4 h-4 transition-colors ${
                          isFavorited(route.id)
                            ? "text-star fill-star"
                            : "text-faint active:text-star"
                        }`}
                      />
                    </button>
                  </div>
                  )}
                </LongList>
              </div>
            )}
          </>
        )}

        {searchTab === "station" && (
          <>
            {(stationStatus === "idle" || stationStatus === "loading") && (
              <div className="bg-surface rounded-card border border-line overflow-hidden divide-y divide-line">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="min-h-16 px-4 py-3 flex items-center gap-3">
                    <LoadingSkeleton className="w-9 h-9 rounded-tile shrink-0" />
                    <LoadingSkeleton className="h-4 flex-1" />
                  </div>
                ))}
              </div>
            )}
            {/* 오류 안내 글은 muted다(0단계 ui.tsx와 같음). 예전 빨간 글자는
                4-2에서 빨강을 점과 아이콘에만 쓰기로 해서 바꿨다. */}
            {stationStatus === "error" && (
              <p className="text-body text-muted text-center py-8">
                정류장 목록을 불러오지 못했어요
              </p>
            )}
            {stationStatus === "success" && stations.length === 0 && (
              <EmptyState
                icon={MapPin}
                title="검색 결과가 없어요"
                subtitle="다른 정류장명으로 검색해 보세요"
              />
            )}
            {stationStatus === "success" && stations.length > 0 && (
              <div className="bg-surface rounded-card border border-line overflow-hidden divide-y divide-line">
                <LongList items={stations}>
                  {(station) => (
                  <div
                    key={station.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openStation(station)}
                    onKeyDown={(e) => e.key === "Enter" && openStation(station)}
                    className="w-full min-h-16 px-4 py-3 flex items-center gap-3 cursor-pointer select-none touch-manipulation press-row active:bg-canvas"
                  >
                    {/* 정류장 결과는 홈 최근 본 노선(7-8)과 같은 36px 아이콘 타일
                        (brand-soft + brand 아이콘 18px). 예전에는 회색 타일에
                        초록 핀이었다. */}
                    <span className="w-9 h-9 rounded-tile bg-brand-soft flex items-center justify-center shrink-0">
                      <MapPin className="w-4.5 h-4.5 text-brand" aria-hidden="true" />
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-body-strong text-ink truncate">
                        {station.name}
                      </p>
                      {station.arsId && (
                        <p className="text-caption text-muted mt-0.5">
                          정류장번호 {station.arsId}
                        </p>
                      )}
                    </div>
                    <button
                      onClick={(e) => toggleStationFavorite(station, e)}
                      aria-label={isStationFavorited(station.id) ? "즐겨찾기에서 빼기" : "즐겨찾기에 추가"}
                      /* 위와 같은 이유로 오른쪽은 6px만, 왼쪽은 10px 넓힌다. */
                      className="press relative p-1.5 rounded-full active:bg-canvas before:content-[''] before:absolute before:-inset-y-2 before:-left-2.5 before:-right-1.5"
                    >
                      <Star
                        className={`w-4 h-4 transition-colors ${
                          isStationFavorited(station.id)
                            ? "text-star fill-star"
                            : "text-faint active:text-star"
                        }`}
                      />
                    </button>
                  </div>
                  )}
                </LongList>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );

  return (
    <ScreenStack {...view} instant={openedFromOutside}>
      {content}
    </ScreenStack>
  );
}

/**
 * 도착 목록의 한 노선이 "어디로 가는지"를 만든다.
 *
 * "기점 → 종점"을 다 쓰면 도착 시간 열(96px)과 배지(56px) 사이에 130px밖에
 * 남지 않아 종점이 잘린다 — 정작 중요한 쪽이 잘린다. 정류장에 서 있는
 * 사람에게 필요한 건 출발지가 아니라 향하는 곳이므로 "OO 방면"만 쓴다
 * (버스 정류장 안내판의 표기와도 같다).
 *
 * TAGO 도착 응답에는 방향 정보가 없어서 이미 받아 둔 노선 목록으로 채운다
 * (새로 조회하지 않는다). 못 찾으면 undefined를 돌려주고 호출 쪽이
 * 예전처럼 노선 번호를 쓴다.
 */
function routeHeadsign(
  sr: StationRoute,
  routes: Route[] | null | undefined,
): string | undefined {
  const match = routes?.find(
    (r) => r.number === sr.routeNo || r.rawNumber === sr.routeNo,
  );
  const end = match?.end?.trim();
  return end ? `${end} 방면` : undefined;
}

/** B1. 정류장에 오는 버스 한 장. 도착 목록에서 재사용합니다. */
function StationRouteCard({
  sr,
  directionLabel,
  isFavorited,
  isAdding,
  onSelect,
  onToggleFavorite,
}: {
  sr: StationRoute;
  /** "평화동종점 방면". 노선 목록에서 찾지 못하면 undefined. */
  directionLabel?: string;
  isFavorited: boolean;
  isAdding: boolean;
  onSelect: () => void;
  onToggleFavorite: () => void;
}) {
  const minutes = sr.arrtime != null ? arrivalMinutesFromSeconds(sr.arrtime) : null;
  // 시간을 믿을 수 없어 버린 경우에도(arrivalPlausibility 검증) 남은 정거장
  // 수는 GPS 실측이라 그대로 알린다. "도착정보 없음"으로 뭉뚱그리면 버스가
  // 코앞에 온 것도 모르게 된다.
  const stopsOnly = minutes == null ? sr.arrprevstationcnt ?? null : null;
  const hasLiveInfo = minutes != null || stopsOnly != null;
  // 이 목록은 20초마다 통째로 새로 받고 노선별 이력을 두지 않아 지연 추적은 하지 않고,
  // 값이 있으면 항상 "실시간"으로 표시합니다(A1).
  const reliability: ReliabilityState =
    hasLiveInfo ? { source: "realtime", delayed: false } : { source: "unknown", delayed: false };
  const isMain = sr.category === "본선";

  /* 오른쪽 열에 들어갈 두 줄. 위는 시간, 아래는 남은 정거장 수.
     예전에는 둘을 한 줄에 가로로 붙였는데, 왼쪽 이름 길이에 따라 시간 위치가
     줄마다 달라져 눈으로 훑기 어려웠다. */
  const timeLabel =
    minutes != null
      ? minutes <= 0
        ? "곧 도착"
        : `${minutes}분`
      : stopsOnly != null
        ? stopsOnly <= 0
          ? "곧 도착"
          : `${stopsOnly}정거장`
        : "정보 없음";
  const stopsLabel =
    minutes != null && sr.arrprevstationcnt != null
      ? `${sr.arrprevstationcnt}정거장`
      : "";

  // 근거가 없으면 흐리게 물러나고, 3분 이하면 브랜드 색으로 끌어올린다.
  const etaTone = !hasLiveInfo
    ? "text-faint"
    : minutes != null && minutes <= 3
      ? "text-brand"
      : "text-ink";

  return (
    /* 즐겨찾기 별을 행 버튼 "안"에 두면 button 안에 button이 들어가 잘못된
       HTML이 된다. 브라우저가 중첩 버튼을 어떻게 펼칠지는 정해져 있지 않아서
       별을 눌러도 바깥 행이 먼저 먹어 노선 상세로 넘어가 버릴 수 있다.
       홈 화면과 같은 방법으로 형제로 분리하고, 별은 행 위에 겹쳐 놓는다.
       행 오른쪽 패딩(pr-12)이 별이 앉을 자리를 미리 비워 둔다. */
    <div className="relative bg-surface rounded-card border border-line">
      <button
        type="button"
        onClick={onSelect}
        disabled={isAdding}
        /* 한 판 안의 행이 아니라 독립된 카드 한 장이다. 도착 시간을 오른쪽
           고정폭 열에 두면 배지와 시간이 화면 양 끝으로 갈라져 한 카드가 두
           덩어리로 읽혔다. 배지 옆에 세로로 쌓으면 배지 -> 방향 -> 시간으로
           시선이 한 줄기로 내려간다(홈 즐겨찾기 카드와 같은 문법). */
        className="w-full text-left flex items-center gap-3.5 select-none touch-manipulation press-row active:bg-canvas rounded-card py-4 pl-4 pr-12"
      >
        {/* 배지 색은 4-2(본선 brand, 분선 route-branch 초록. 예전에는 live와 같은
            값이었고, 녹색 복원 뒤로는 한 단계 밝은 emerald-600), 모서리는 노선 배지의 12px.
            크기는 이 카드에서만 쓰는 56px 정사각형을 그대로 둔다. */}
        <div
          className={`relative w-14 h-14 rounded-tile flex items-center justify-center shrink-0 ${
            isMain ? "bg-route-main" : "bg-route-branch"
          }`}
        >
          <span className="text-body-strong font-bold text-white tabular-nums truncate max-w-full px-1">
            {sr.routeNo}
          </span>
          <span className="sr-only">{sr.category}</span>
          {isFavorited && (
            <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-star flex items-center justify-center ring-2 ring-surface">
              <Star className="w-2.5 h-2.5 text-white fill-white" aria-hidden="true" />
            </span>
          )}
        </div>

        <div className="flex-1 min-w-0">
          {/* 배지가 이미 노선 번호를 크게 들고 있어서, 여기에 "104번"을 또 쓰면
              가장 진한 글자가 아무 정보도 더하지 않는다. 이 버스가 어디로
              가는지를 넣는다. 방향을 못 찾은 경우에만 노선 번호로 돌아간다. */}
          <p className="text-body-strong text-ink truncate">
            {directionLabel ?? `${sr.routeNo}번`}
          </p>

          {/* 도착 줄. 높이를 고정해 로딩 -> 값 -> 오류 사이에 카드 높이가
              변하지 않게 한다(20초마다 갱신된다). 예전 26px 숫자(px라 큰 글씨를
              따라가지 않았다)는 5장 "목록의 도착 분" Title로 바꿨다. 높이도
              rem(h-6 = Title 한 줄)이라 큰 글씨에서 함께 커진다. */}
          <div className="mt-0.5 flex items-baseline gap-2 min-w-0 h-6">
            <span
              className={`text-title tabular-nums shrink-0 ${etaTone}`}
            >
              {timeLabel}
            </span>
            {stopsLabel && (
              <span className="text-caption text-muted tabular-nums shrink-0">
                {stopsLabel}
              </span>
            )}
          </div>

          {/* 신뢰도 칩 자리(높이 20px)를 늘 잡아 둔다. 예전에는 칩이 있을 때만
              줄이 생겨, 불러오는 중 모양(칩 자리 12px)에서 값으로 바뀔 때 카드가
              커졌다(1단계 리뷰에서 남은 항목). */}
          <div className="mt-1 h-5">
            {hasLiveInfo && <ReliabilityTag reliability={reliability} />}
          </div>
        </div>
      </button>

      {isAdding ? (
        <span className="absolute top-1/2 -translate-y-1/2 right-4 w-4 h-4 border-2 border-line border-t-brand rounded-full animate-spin" />
      ) : (
        <button
          type="button"
          onClick={onToggleFavorite}
          /* 이미 absolute라 ::before가 이 버튼 기준으로 잡힌다. 오른쪽 여유가
             8px뿐이라 4px만 넓히고 나머지는 왼쪽(행 안쪽)으로 가져온다. */
          className="press absolute top-1/2 -translate-y-1/2 right-2 p-2 rounded-full active:bg-canvas touch-manipulation before:content-[''] before:absolute before:-inset-y-1.5 before:-left-2 before:-right-1"
          aria-label={isFavorited ? "즐겨찾기 해제" : "즐겨찾기 추가"}
        >
          <Star
            className={`w-4 h-4 transition-colors ${
              isFavorited ? "text-star fill-star" : "text-faint"
            }`}
          />
        </button>
      )}
    </div>
  );
}

function StationDetail({
  station,
  onBack,
  onSelectRoute,
}: {
  station: Station;
  onBack: () => void;
  onSelectRoute: (route: Route) => void;
}) {
  const { state, dispatch } = useApp();

  const [routes, setRoutes] = useState<StationRoute[]>([]);
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [addingRouteNo, setAddingRouteNo] = useState<string | null>(null);

  const { data: allRoutes } = useAsync(() => fetchAllRoutes(), []);

  const [detailTab, setDetailTab] = useState<"arrival" | "all">("arrival");
  const [showMoreRoutes, setShowMoreRoutes] = useState(false);
  const [allViaRoutes, setAllViaRoutes] = useState<Route[]>([]);
  const [allStatus, setAllStatus] = useState<
    "idle" | "loading" | "success" | "error"
  >("idle");

  // 실시간 도착 노선 불러오기. 예전에는 화면을 열 때 한 번만 받아서, 켜 둔 채
  // 기다리면 버스가 코앞에 와도 처음 본 시간이 그대로였다. "실시간 도착" 탭을
  // 보는 동안만 20초마다 다시 받는다.
  const loadedRef = useRef<{ stationId: string; at: number } | null>(null);
  useAutoRefresh(detailTab === "arrival" ? station.id : null, (isCancelled) => {
    const loaded = loadedRef.current;
    if (
      !loaded ||
      loaded.stationId !== station.id ||
      isArrivalStale(loaded.at, Date.now())
    ) {
      loadedRef.current = null;
      setRoutes([]);
      setStatus("loading");
    }

    fetchRoutesForStation(station.id)
      .then((list) => {
        if (isCancelled()) return;

        loadedRef.current = { stationId: station.id, at: Date.now() };
        setRoutes(list);
        setStatus("success");
      })
      .catch(() => {
        if (isCancelled()) return;

        loadedRef.current = null;
        setRoutes([]);
        setStatus("error");
      });
  });

  // 전체 경유노선 불러오기
  //
  // 예전에는 노선 454개를 하나씩 순서대로(await) 조회하면서 정류장 이름이
  // 일치하는지 확인했다 - 정류장 하나 보려고 수백 번 API를 순차 호출하는
  // 셈이라 느렸고, 정류장명만 비교하다 보니 같은 이름의 다른 위치 정류장과
  // 섞일 위험도 있었다. 정류장(node_id) 기준으로 노선-정류장 관계를 한 번에
  // 조회하면 두 문제가 한 번에 해결된다.
  useEffect(() => {
    if (detailTab !== "all") return;

    let cancelled = false;

    setAllStatus("loading");

    const jeonjuNodeId = station.id.replace(/^[A-Za-z]+/, "");

    fetchRoutesForStop(jeonjuNodeId)
      .then((matched) => {
        if (cancelled) return;
        setAllViaRoutes(matched);
        setAllStatus("success");
      })
      .catch(() => {
        if (!cancelled) setAllStatus("error");
      });

    return () => {
      cancelled = true;
    };
  }, [detailTab, station.id]);

  // 실시간 노선 즐겨찾기 여부.
  //
  // 노선 "번호"로 비교하면 안 된다. 같은 번호를 여러 방향이 공유하기 때문에
  // (운영 DB 기준 "85"번 11개, "48"·"84"번 각 10개), 한 정류장을 양방향이
  // 지나가면 반대 방향 즐겨찾기가 서로를 같은 것으로 인식한다.
  // sr.routeId는 방향별로 고유하므로(stationService가 `JUB${route.id}`로 생성)
  // 그것으로 비교한다.
  const isArrivalFavorited = (sr: StationRoute) =>
    state.favorites.some(
      (f) =>
        f.type === "stop_route" &&
        f.tagoRouteId === sr.routeId &&
        isSameStop(f, station.id, station.name)
    );

// 전체 경유노선 즐겨찾기 여부
const isAllRouteFavorited = (route: Route) =>
  state.favorites.some(
    (f) =>
      f.type === "stop_route" &&
      f.appRouteId === route.id &&
      isSameStop(f, station.id, station.name)
  );

  // 실시간 노선 즐겨찾기
  const handleRouteClick = async (sr: StationRoute) => {
    // 중복 판정도 번호가 아니라 방향별 고유 ID로 한다. 번호로 비교하면
    // 반대 방향을 추가하려 할 때 기존 즐겨찾기를 "이미 있다"고 보고 지워버린다.
    // 정류장도 같은 이유로 이름이 아니라 nodeId로 본다(isSameStop 참고).
    const existing = state.favorites.find(
      (f) =>
        f.type === "stop_route" &&
        f.tagoRouteId === sr.routeId &&
        isSameStop(f, station.id, station.name)
    );

    if (existing) {
      dispatch({
        type: "REMOVE_FAVORITE",
        id: existing.id,
      });

      showToast("즐겨찾기에서 삭제했어요");
      return;
    }

    setAddingRouteNo(sr.routeNo);

    try {
      // 번호로 찾으면 같은 번호의 다른 방향이 먼저 걸릴 수 있다.
      // sr.routeId는 stationService가 우리 route.id로 만든 값(`JUB${id}`)이라
      // 접두사만 떼면 방향까지 정확한 노선을 바로 집을 수 있다.
      const appRouteId = stripCityPrefix(sr.routeId);
      const appRoute =
        allRoutes?.find((r) => r.id === appRouteId) ??
        // 혹시 목록에 없으면(캐시 시점 차이 등) 기존처럼 번호로 폴백
        allRoutes?.find((r) => r.number === sr.routeNo || r.rawNumber === sr.routeNo);

      dispatch({
        type: "ADD_FAVORITE",
        favorite: {
          id: `fav-stop-${station.id}-${sr.routeId}`,
          type: "stop_route",
          name: station.name,
          label: sr.routeNo,
          refId: `${station.id}-${sr.routeId}`,
          tagoNodeId: station.id,
          tagoRouteId: sr.routeId,
          appRouteId: appRoute?.id,
          stopName: station.name,
          routeNumber: sr.routeNo,
        },
      });

      showToast("즐겨찾기에 추가했어요");
    } catch {
      showToast("즐겨찾기 추가에 실패했어요");
    } finally {
      setAddingRouteNo(null);
    }
  };

  // 전체 경유노선 즐겨찾기
  const handleAllRouteClick = async (route: Route) => {
    const existing = state.favorites.find(
      (f) =>
        f.type === "stop_route" &&
        f.appRouteId === route.id &&
        isSameStop(f, station.id, station.name)
    );

    if (existing) {
      dispatch({
        type: "REMOVE_FAVORITE",
        id: existing.id,
      });

      showToast("즐겨찾기에서 삭제했어요");
      return;
    }

    setAddingRouteNo(route.number);

    try {
      const tagoRouteId = await resolveRouteId(route);

      if (!tagoRouteId) {
        showToast("이 노선은 아직 실시간 도착정보를 지원하지 않아요");
        return;
      }

      dispatch({
        type: "ADD_FAVORITE",
        favorite: {
          id: `fav-stop-${station.id}-${tagoRouteId}`,
          type: "stop_route",
          name: station.name,
          label: route.number,
          refId: `${station.id}-${tagoRouteId}`,
          tagoNodeId: station.id,
          tagoRouteId,
          appRouteId: route.id,
          stopName: station.name,
          routeNumber: route.number,
        },
      });

      showToast("즐겨찾기에 추가했어요");
    } catch {
      showToast("즐겨찾기 추가에 실패했어요");
    } finally {
      setAddingRouteNo(null);
    }
  };

  // B1. 차분한 인터페이스: 지금 임박한 버스 1~2개만 크게 강조하고 나머지는 접어둡니다.
  // 즐겨찾기 여부가 아니라 "지금 이 순간 가장 급한 버스"를 최우선으로 정렬합니다.
  const sortedRoutes = useMemo(() => {
    // 정렬에만 쓰는 값이고 화면에는 절대 표시하지 않는다.
    //
    // 도착 시간이 GPS 정거장 수와 앞뒤가 안 맞아 버려진 노선은(stationService의
    // arrivalPlausibility 검증) 정거장 수만 남는다. 그런데 시간이 버려지는 건
    // 대개 버스가 코앞에 와 있을 때라, 시간 없는 항목을 뒤로 밀면 정작 제일
    // 급한 버스가 "지금 타야 할 버스"에서 빠진다. 정거장당 대략 90초로 환산해
    // 같은 축에 놓고 비교한다.
    const urgency = (r: StationRoute) =>
      r.arrtime ?? (r.arrprevstationcnt != null ? r.arrprevstationcnt * 90 : Infinity);
    return [...routes].sort((a, b) => {
      const aKey = urgency(a);
      const bKey = urgency(b);
      if (aKey !== bKey) return aKey - bKey;
      return (a.arrprevstationcnt ?? Infinity) - (b.arrprevstationcnt ?? Infinity);
    });
  }, [routes]);

  const HERO_COUNT = 3;
  // "실시간 도착" 탭은 지금 실제로 다가오고 있는 버스만 보여주는 탭이다.
  // 정류장을 지나는 노선 전체 목록은 "전체 경유노선" 탭의 몫이므로,
  // 여기서는 도착정보가 있는 노선만 남긴다.
  //
  // 시간이 없어도 남은 정거장 수가 있으면 남긴다 — 시간을 믿을 수 없어 버린
  // 노선(arrivalPlausibility 검증)도 버스가 다가오고 있다는 사실 자체는
  // GPS로 확인된 것이라, 이 탭에서 빼면 코앞의 버스가 통째로 사라진다.
  const routesWithInfo = sortedRoutes.filter(
    (r) => r.arrtime != null || r.arrprevstationcnt != null,
  );
  const heroRoutes = routesWithInfo.slice(0, HERO_COUNT);
  const restRoutes = routesWithInfo.slice(HERO_COUNT);

  return (
    // 맨 아래 pb-5: App 스크롤 영역이 남기는 0.5rem과 더해 하단 탭 위 28px.
    <div className="bg-canvas pb-5">
      {/* 얇은 헤더(8장 공통 헤더와 같은 문법): canvas 바탕, 안전영역 + 3.5rem,
          아래 선 없음. 이 화면은 App 스크롤 영역 안에서 스크롤되므로 헤더가
          sticky다 — canvas 바탕이 불투명해 밑으로 지나가는 카드가 비치지 않는다.
          예전에는 흰 바탕 + 아래 선 + 최소 3.5rem 윗여백(pt-safe-14)이었다.
          뒤로 가기는 알림 화면과 같은 원형 버튼이다(ui.tsx BackButton). 예전
          작은 화살표는 왼쪽이 화면 가장자리까지 10px뿐이라 누르는 영역을
          8px만 넓혔다. 원형은 버튼 자체가 40px이라 그런 조정이 필요 없다. */}
      <AppHeader>
          <BackButton onClick={onBack} />

          <div className="app-header-title flex-1 min-w-0">
            <h1 className="text-title text-ink truncate">
              {station.name}
            </h1>

            {station.arsId && (
              <p className="text-caption text-muted">
                정류장번호 {station.arsId}
              </p>
            )}
          </div>
      </AppHeader>

      {/* 탭. 버스 검색의 노선/정류장 전환과 같은 모양(8장): line 틀 + 흰 알약.
          누르는 영역도 같다: 알약 37px을 위아래 4px씩 넓혀 45px(5단계에서 3px → 4px). */}
      <div className="px-5 pt-2">
        <div className="relative flex bg-line rounded-full p-1">
          <SegmentPill second={detailTab === "all"} />
          <button
            onClick={() => setDetailTab("arrival")}
            className={`relative flex-1 py-2 rounded-full text-body press select-none touch-manipulation before:content-[''] before:absolute before:inset-x-0 before:-inset-y-1 ${
              detailTab === "arrival"
                ? "text-brand font-semibold"
                : "text-ink"
            }`}
          >
            실시간 도착
          </button>

          <button
            onClick={() => setDetailTab("all")}
            className={`relative flex-1 py-2 rounded-full text-body press select-none touch-manipulation before:content-[''] before:absolute before:inset-x-0 before:-inset-y-1 ${
              detailTab === "all"
                ? "text-brand font-semibold"
                : "text-ink"
            }`}
          >
            전체 경유노선
          </button>
        </div>
      </div>

      <div className="px-5 pt-4">

        {/* ========================= */}
        {/* 실시간 도착 탭 */}
        {/* ========================= */}

        {detailTab === "arrival" && (
          <>
            {status === "loading" && (
              /* 완성된 목록과 같은 모양(한 판 + 구분선, 같은 행 높이)으로 깔아야
                 값이 들어올 때 목록이 튀지 않는다. */
              /* 줄마다 실제 카드와 같은 높이의 자리를 잡는다: 방향 줄(Body-strong
                 한 줄 = 1.5em), 도착 줄(h-6), 칩 줄(h-5). 예전에는 막대 높이를
                 px로 따로 맞춰 칩 줄이 12px뿐이었고, 값이 들어오면 카드가 커졌다. */
              <div className="space-y-2.5">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="bg-surface rounded-card border border-line py-4 pl-4 pr-12 flex items-center gap-3.5"
                  >
                    <LoadingSkeleton className="w-14 h-14 rounded-tile shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="text-body-strong h-[1.5em] flex items-center">
                        <LoadingSkeleton className="h-4 w-[7.5rem]" />
                      </div>
                      <div className="mt-0.5 h-6 flex items-center">
                        <LoadingSkeleton className="h-5 w-[5.5rem]" />
                      </div>
                      <div className="mt-1 h-5">
                        <LoadingSkeleton className="h-5 w-[3.25rem] rounded-full" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {status === "error" && (
              <p className="text-body text-muted text-center py-8">
                노선 정보를 불러오지 못했어요
              </p>
            )}

            {status === "success" && routesWithInfo.length === 0 && (
              <EmptyState
                icon={BusIcon}
                title="지금 도착 예정인 버스가 없어요"
                subtitle="배차 간격이 길거나 운행 시간이 아닐 수 있어요"
              />
            )}

            {status === "success" && routesWithInfo.length > 0 && (
              /* 버스 한 대 한 대가 "언제 오는가"를 담은 독립된 정보 단위다.
                 한 판 안에 구분선으로 나누면 설정 목록처럼 읽혀서 어느 카드의
                 도착 시간인지가 눈에 안 들어온다. 카드를 띄우고 사이를 벌린다
                 (홈 즐겨찾기와 같은 문법). */
              <div className="space-y-2.5">
                {heroRoutes.length > 0 && (
                  <>
                    {heroRoutes.map((sr) => (
                        <StationRouteCard
                          key={sr.routeId}
                          sr={sr}
                          directionLabel={routeHeadsign(sr, allRoutes)}
                          isFavorited={isArrivalFavorited(sr)}
                          isAdding={addingRouteNo === sr.routeNo}
                          onSelect={() => {
                            const appRoute = allRoutes?.find(
                              (r) => r.number === sr.routeNo || r.rawNumber === sr.routeNo
                            );
                            if (appRoute) onSelectRoute(appRoute);
                            else showToast("노선 정보를 찾을 수 없어요");
                          }}
                          onToggleFavorite={() => handleRouteClick(sr)}
                        />
                      ))}
                  </>
                )}

                {(showMoreRoutes || heroRoutes.length === 0) && (
                  <>
                    {restRoutes.map((sr) => (
                      <StationRouteCard
                        key={sr.routeId}
                        sr={sr}
                        directionLabel={routeHeadsign(sr, allRoutes)}
                        isFavorited={isArrivalFavorited(sr)}
                        isAdding={addingRouteNo === sr.routeNo}
                        onSelect={() => {
                          const appRoute = allRoutes?.find(
                            (r) => r.number === sr.routeNo || r.rawNumber === sr.routeNo
                          );
                          if (appRoute) onSelectRoute(appRoute);
                          else showToast("노선 정보를 찾을 수 없어요");
                        }}
                        onToggleFavorite={() => handleRouteClick(sr)}
                      />
                    ))}
                  </>
                )}

                {/* 카드들이 독립돼 있으므로 이 버튼도 카드 바깥에 둔다. */}
                {restRoutes.length > 0 && heroRoutes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowMoreRoutes((v) => !v)}
                    className="press relative w-full flex items-center justify-center gap-1 pt-1 pb-2 text-caption text-muted active:text-ink before:content-[''] before:absolute before:inset-x-0 before:-inset-y-2"
                  >
                    {showMoreRoutes ? "접기" : `다른 노선 ${restRoutes.length}개 더 보기`}
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-normal ${showMoreRoutes ? "rotate-180" : ""}`}
                    />
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {/* ========================= */}
        {/* 전체 경유노선 탭 */}
        {/* ========================= */}

        {detailTab === "all" && (
          <>
            {allStatus === "loading" && (
              /* 완성된 목록과 같은 모양(한 판 + 구분선, 같은 행 높이)으로 깔아야
                 값이 들어올 때 목록이 튀지 않는다. */
              <div className="bg-surface rounded-card border border-line overflow-hidden divide-y divide-line">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="min-h-16 px-4 py-3 flex items-center gap-3">
                    <LoadingSkeleton className="w-12 h-9 rounded-tile shrink-0" />
                    <LoadingSkeleton className="h-4 flex-1" />
                    <LoadingSkeleton className="h-4 w-4 rounded-full shrink-0" />
                  </div>
                ))}
              </div>
            )}

            {allStatus === "error" && (
              <p className="text-body text-muted text-center py-8">
                경유 노선을 불러오지 못했어요
              </p>
            )}

            {allStatus === "success" &&
              allViaRoutes.length === 0 && (
                <EmptyState
                  icon={BusIcon}
                  title="경유 노선이 없어요"
                  subtitle="정류장 이름이 일치하는 노선이 없습니다"
                />
              )}

            {allStatus === "success" &&
              allViaRoutes.length > 0 && (
                <div className="bg-surface rounded-card border border-line overflow-hidden divide-y divide-line">
                  {allViaRoutes.map((route) => {
                    const isMain = isMainRoute(route.name);
                    return (
                    <div
                      key={route.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectRoute(route)}
                      onKeyDown={(e) => e.key === "Enter" && onSelectRoute(route)}
                      className="w-full min-h-16 px-4 py-3 text-left flex items-center gap-3 cursor-pointer select-none touch-manipulation press-row active:bg-canvas"
                    >
                      {/* 노선 검색 결과와 같은 배지를 쓴다. 같은 것(노선)을
                          두 화면에서 다르게 그릴 이유가 없다. 4단계부터 그 배지가
                          7-5 배지(48×36, 번호만)가 되어 본선/분선은 화면 읽기용
                          글자로만 남는다. 예전에는 배지 안 작은 글자로 보였다. */}
                      <div
                        className={`min-w-12 h-9 px-1 rounded-tile flex items-center justify-center shrink-0 text-white ${
                          isMain ? "bg-route-main" : "bg-route-branch"
                        }`}
                      >
                        <span className="text-body-strong font-bold tabular-nums whitespace-nowrap">
                          {route.number}
                        </span>
                        <span className="sr-only">{isMain ? "본선" : "분선"}</span>
                      </div>

                      {/* 배지에 번호가 이미 있다. 진한 글자에는 이 노선이
                          어디로 가는지를 넣는다 — 노선 검색 결과와 같은 읽는
                          순서가 된다. */}
                      <div className="flex-1 min-w-0">
                        <p className="text-body-strong text-ink truncate">
                          {route.start} → {route.end}
                        </p>
                      </div>

                      {addingRouteNo === route.number ? (
                        <span className="w-4 h-4 border-2 border-line border-t-brand rounded-full animate-spin shrink-0" />
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAllRouteClick(route);
                          }}
                          /* 검색 결과의 별과 같은 이유·같은 값(오른쪽 여유 12px). */
                          className="press relative p-1 -m-1 shrink-0 rounded-full active:bg-canvas touch-manipulation before:content-[''] before:absolute before:-inset-y-2.5 before:-left-3 before:-right-2"
                          aria-label="즐겨찾기"
                        >
                          <Star
                            className={`w-4 h-4 transition-colors ${
                              isAllRouteFavorited(route)
                                ? "text-star fill-star"
                                : "text-faint"
                            }`}
                          />
                        </button>
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
          </>
        )}
      </div>
    </div>
  );
}

function RouteDetail({ route, onBack }: { route: Route; onBack: () => void }) {
  const { data: stops, status, retry } = useAsync(() => fetchStopsForRoute(route.id), [route.id]);
  const { state, dispatch } = useApp();
  const [showSchedule, setShowSchedule] = useState(false);
  const {
    data: buses,
    status: busStatus,
    error: busError,
    lastUpdated,
    retry: retryBuses,
  } = useBusLocations(route);
  // 실시간 버스를 정류장에 붙일 때는 하차 알림·도착정보와 같은 환산 로직
  // (resolveBusStopIndex)을 쓴다. 화면마다 다른 방식으로 버스 위치를 구하면
  // 같은 버스가 화면마다 다른 정류장에 있는 것으로 보인다.
  //
  // 예전에는 여기서 `id:<nodeId>` / `nm:<이름>` 키로 직접 묶었는데, 정류장
  // ID를 안 내려주는 버스는(busLocationService의 nodeId 주석 참고) 이름 키
  // 하나로만 들어가는 반면 조회는 정류장마다 따로 해서, 같은 이름의 정류장이
  // 둘 있는 노선(운영 DB 기준 454개 중 142개, 31%)에서는 버스 한 대가 양쪽
  // 정류장에 동시에 "여기 있음"으로 그려졌다. 예로 10번의 "추동"은 순번
  // 12·13에 각각 있는 다른 정류장이다.
  //
  // 위치를 목록 내 index로 확정해서 묶으면 한 버스는 정확히 한 정류장에만
  // 붙고, 어느 쪽인지 가릴 근거가 없으면(index -1) 아무 데도 그리지 않는다.
  const busesByStopIndex = useMemo(() => {
    const map = new Map<number, NonNullable<typeof buses>>();
    if (!buses || !stops) return map;
    for (const bus of buses) {
      const { index } = resolveBusStopIndex(stops, bus.nodeId, bus.nodeOrder, bus.nodeName);
      if (index === -1) continue;
      const list = map.get(index);
      if (list) list.push(bus);
      else map.set(index, [bus]);
    }
    return map;
  }, [buses, stops]);
    const [addingStopId, setAddingStopId] = useState<string | null>(null);

const isArrivalFavorited = (stop: BusStop) =>
  state.favorites.some(
    (f) => f.type === "stop_route" &&
    f.appRouteId === route.id &&
    isSameStop(f, stop.id, stop.name)
  );

const handleStopClick = async (stop: BusStop) => {
  // 바로 위 isArrivalFavorited와 같은 기준(appRouteId + nodeId)으로 찾아야 한다.
  // routeNumber로 찾으면 같은 번호의 반대 방향 즐겨찾기를 지워버리고,
  // 정류장을 이름으로 찾으면 같은 이름의 다른 정류장을 지워버린다.
  const existing = state.favorites.find(
    (f) =>
      f.type === "stop_route" &&
      f.appRouteId === route.id &&
      isSameStop(f, stop.id, stop.name)
  );
  if (existing) {
    dispatch({ type: "REMOVE_FAVORITE", id: existing.id });
    showToast("즐겨찾기에서 삭제했어요");
    return;
  }

  setAddingStopId(stop.id);
  try {
    // routeId/nodeId를 다시 조회할 필요가 없다. stop은 이미 이 노선의
    // fetchStopsForRoute 결과 그 자체라 stop.id가 정확한 TAGO nodeId이고
    // (JUB<brtStdid> = TAGO routeId 형식은 계산만으로 나온다), 굳이 TAGO에
    // 실시간으로 되물어 같은 답을 늦게 받을 이유가 없다.
    const routeId = `JUB${route.id}`;
    const nodeId = stop.id;
    if (!route.id || !nodeId) {
      showToast("이 정류장은 아직 실시간 도착정보를 지원하지 않아요");
      return;
    }
    dispatch({
      type: "ADD_FAVORITE",
      favorite: {
        id: `fav-stop-${route.id}-${stop.id}`,
        type: "stop_route",
        name: stop.name,
        label: route.number,
        refId: `${route.id}-${stop.id}`,
        tagoNodeId: nodeId,
        tagoRouteId: routeId,
        appRouteId: route.id,
        stopName: stop.name,
        routeNumber: route.number,
      },
    });
    showToast("즐겨찾기에 추가했어요");
  } catch {
    showToast("즐겨찾기 추가에 실패했어요");
  } finally {
    setAddingStopId(null);
  }
};
  

 
  return (
    // 맨 아래 pb-5: App 스크롤 영역이 남기는 0.5rem과 더해 하단 탭 위 28px.
    <div className="bg-canvas pb-5">
      {/* 얇은 헤더(정류장 상세와 같음): canvas 바탕, 제목 줄 안전영역 + 3.5rem,
          아래 선 없음, sticky. 예전에는 흰 바탕 + 아래 선 + pt-safe-14였다.
          운행 정보 줄과 배차시간 버튼은 예전처럼 헤더 안에 함께 붙어 있다. */}
      <AppHeader
        lower={
          <>
            {/* 값이 없는 항목은 라벨만 남아 "-" 하나가 줄 끝에 떠 있었다.
                있는 것만 쓴다. */}
            <div className="flex items-center gap-4 mt-1 text-caption text-muted">
              <span>첫차 {route.firstBus}</span>
              <span>막차 {route.lastBus}</span>
              <span>배차 {route.interval}</span>
              {route.distance && route.distance !== "-" && <span>{route.distance}</span>}
            </div>
            <button
              onClick={() => setShowSchedule(true)}
              /* 파랑은 이 앱에서 "곧 온다"는 뜻이다. 보조 동작인 이 버튼이
                 파란 글씨를 쓰면 도착 시간과 같은 무게로 읽힌다. 예전에는 회색
                 면으로 내렸고, canvas 헤더 위인 지금은 흰 면 + 1px line + ink
                 글자로 낮춘다(검색창과 같은 full 모서리). */
              className="press relative mt-3 w-full flex items-center justify-center gap-1.5 py-2.5 bg-surface border border-line text-ink rounded-full text-body font-semibold active:bg-canvas select-none touch-manipulation before:content-[''] before:absolute before:inset-x-0 before:-inset-y-0.5"
            >
              <Clock className="w-4 h-4 text-faint" aria-hidden="true" />
              배차시간 보기
              <ChevronDown className="w-4 h-4 text-faint" aria-hidden="true" />
            </button>
          </>
        }
      >
          <BackButton onClick={onBack} />
          {/* 예전에는 "본선104"처럼 분류와 번호가 붙어 한 단어로 읽혔다.
              번호를 제목으로 세우고 분류는 옆의 작은 태그로 내린다. */}
          <div className="app-header-title flex-1 min-w-0">
            <h1 className="flex items-baseline gap-1.5 text-title text-ink">
              {route.number}번
              <span className="text-caption text-muted">
                {getRouteCategory(route.name)}
              </span>
            </h1>
            <p className="text-caption text-muted truncate">
              {route.start || "기점 정보 없음"} → {route.end || "종점 정보 없음"}
            </p>
          </div>
          {/* 노선 즐겨찾기. 뒤로 가기와 같은 원형 버튼(보이는 원 40px, 누르는
              영역 44px)이라 헤더 양 끝이 같은 모양으로 맞는다. 예전에는 테두리
              없는 별에 누르는 영역만 따로 넓혔다. */}
          <div className="app-header-icon app-header-icon-end shrink-0">
          <button
            onClick={() => {
              const existing = state.favorites.find(
                (f) => f.type === "route" && f.refId === route.id
              );
              if (existing) {
                dispatch({ type: "REMOVE_FAVORITE", id: existing.id });
                showToast("즐겨찾기에서 삭제했어요");
              } else {
                dispatch({
                  type: "ADD_FAVORITE",
                  favorite: {
                    id: `fav-route-${route.id}`,
                    type: "route",
                    name: `${route.number}번`,
                    label: route.number,
                    refId: route.id,
                  },
                });
                showToast("즐겨찾기에 추가했어요");
              }
            }}
            aria-label={
              state.favorites.some((f) => f.type === "route" && f.refId === route.id)
                ? "즐겨찾기에서 빼기"
                : "즐겨찾기에 추가"
            }
            className="relative w-10 h-10 shrink-0 rounded-full bg-surface border border-line flex items-center justify-center active:bg-canvas before:content-[''] before:absolute before:-inset-0.5 select-none touch-manipulation press"
          >
            <Star
              className={`w-5 h-5 transition-colors ${
                state.favorites.some((f) => f.type === "route" && f.refId === route.id)
                  ? "text-star fill-star"
                  : "text-faint"
              }`}
            />
          </button>
          </div>
      </AppHeader>

      {/* 실시간 위치 상태. 점 색은 4-2를 따른다: 연동 중은 실시간 초록(예전
          파랑), 실패는 danger 빨강(점에만 쓰는 색), 그 밖은 faint. 점 옆
          글자가 상태를 말하므로 색만으로 구분하지 않는다.
          초록 점은 4단계에서 진한 live(emerald-700)였는데, 녹색 복원 작업에서
          글자가 없는 점이라 밝은 live-bright(emerald-500)로 바꿨다. */}
      <div className="px-5 pt-1 min-h-[1.125rem] flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            busStatus === "success" && buses && buses.length > 0
              ? "bg-live-bright"
              : busStatus === "error"
              ? "bg-danger"
              : "bg-faint"
          }`}
        />
        <span className="text-caption text-muted">
          {busStatus === "loading" && "실시간 위치 불러오는 중"}
          {busStatus === "error" && busError}
          {busStatus === "success" && buses && buses.length > 0 && "실시간 위치 연동 중"}
          {busStatus === "success" && buses && buses.length === 0 && "현재 운행 중인 버스가 없어요"}
        </span>
        {busStatus === "error" && (
          <button
            onClick={() => retryBuses()}
            /* 화면에서 가장 작은 표적(16.5px)이었다. 글자 크기는 그대로 두고
               위아래로 넓혀 44px를 만든다. 4단계에서 글자가 Caption(18px 줄)이
               되어 위아래 13px씩 넓힌다. */
            className="press relative text-caption font-semibold text-brand ml-auto active:underline before:content-[''] before:absolute before:-inset-x-2 before:-inset-y-[13px]"
          >
            다시 시도
          </button>
        )}
        {busStatus !== "error" && lastUpdated && (
          /* 갱신 시각은 정보라 faint가 아니라 muted다(4-1). 크기는 히어로의
             갱신 시각과 같은 Micro. 예전 10px은 px라 큰 글씨를 따라가지 않았다. */
          <span className="text-micro font-medium text-muted tabular-nums ml-auto">
            {lastUpdated.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })} 갱신
          </span>
        )}
      </div>

      <div className="px-5 pt-3">
        {status === "loading" && (
          <div className="space-y-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <LoadingSkeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        )}
        {status === "error" && <ErrorState onRetry={retry} />}
        {status === "success" && stops && stops.length === 0 && (
          <EmptyState title="경유 정류장 정보가 없어요" />
        )}
        {status === "success" && stops && stops.length > 0 && (
          <div className="relative">
            {/* 세로선은 정류장 점의 가운데(점 16px의 절반 = 0.5rem)를 지난다.
                예전에는 left 19px라 점 가운데(8px)에서 11px 비껴 지나갔다.
                위아래는 첫 점과 마지막 점의 가운데쯤(1.25rem)에서 끝낸다. */}
            <div className="absolute left-[calc(0.5rem-1px)] top-5 bottom-5 w-0.5 bg-line" aria-hidden="true" />
            <div className="space-y-1">
            {stops.map((stop, stopIndex) => {
                const stopBuses = busesByStopIndex.get(stopIndex) ?? [];
                const hasBus = stopBuses.length > 0;

                return (
                  <div key={`${stop.order}-${stop.id}`} className="relative flex items-start gap-3">
                    {/* 정류장 점: 버스가 있으면 brand로 채우고(예전 밝은 파랑은
                        흰 글자 대비 3.7:1), 없으면 흰 면 + faint 테두리. */}
                    <div
                      className={`relative z-10 mt-3 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-[transform,background-color,border-color] duration-normal ${
                        hasBus ? "bg-brand border-brand scale-125" : "bg-surface border-faint scale-100"
                      }`}
                    >
                      {/* B2. 버스가 지금 이 정류장에 있다는 걸 은은한 펄스로 전달 — 장식이 아니라 실시간 상태 신호입니다 */}
                      {hasBus && (
                        <span className="absolute inset-0 rounded-full bg-brand animate-ping opacity-60" />
                      )}
                      <span className="sr-only">{stop.order}</span>
                    </div>
                    <button
                      onClick={() => handleStopClick(stop)}
                      disabled={addingStopId === stop.id}
                      /* 행 사이 간격이 4px뿐이라 위아래 2px씩만 넓힌다. 이웃 행과
                         맞닿기는 해도 겹치지는 않는다(간격 4 -> 0). */
                      className="relative flex-1 flex items-center justify-between py-2.5 px-3 rounded-tile active:bg-surface press-row text-left select-none touch-manipulation before:content-[''] before:absolute before:inset-x-0 before:-inset-y-0.5"
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-micro font-medium text-muted tabular-nums w-5 shrink-0">
                          {stop.order}
                        </span>
                        <span className="text-body text-ink">{stop.name}</span>
                        {/* 버스 표시: brand 알약 + 흰 글자(5.2:1). 예전 밝은 파랑
                            위 10px 흰 글자는 3.7:1이었다. 글자는 Micro(rem). */}
                        {hasBus && (
                          <span
                            key={stopBuses[0].vehicleNo}
                            className="flex items-center gap-1 bg-brand-fill text-white text-micro px-1.5 rounded-full animate-stop-badge-in"
                          >
                            <Navigation className="w-2.5 h-2.5" aria-hidden="true" />
                            {stopBuses[0].vehicleNo || "버스"}
                            {stopBuses.length > 1 && ` +${stopBuses.length - 1}`}
                          </span>
                        )}
                      </div>
                      {addingStopId === stop.id ? (
                        <span className="w-4 h-4 border-2 border-line border-t-brand rounded-full animate-spin shrink-0" />
                      ) : (
                        <Star
                          className={`w-4 h-4 shrink-0 transition-colors ${
                            isArrivalFavorited(stop)
                              ? "text-star fill-star"
                              : "text-faint"
                          }`}
                        />
                      )}
                    </button>
                  </div>
                );
              })}
              </div>
          </div>
        )}
      </div>

      <Overlay
        open={showSchedule}
        variant="sheet"
        onDismiss={() => setShowSchedule(false)}
        panelClass="bg-surface rounded-t-hero sm:rounded-hero w-full max-w-md max-h-[80vh] flex flex-col shadow-sheet"
      >
        <DispatchScheduleModal route={route} onClose={() => setShowSchedule(false)} />
      </Overlay>
    </div>
  );
}

function generateTimetable(firstBus: string, lastBus: string, interval: string): string[] {
  const info = parseInterval(interval);
  if (!info) return [];
  const start = parseTimeToMinutes(firstBus);
  let end = parseTimeToMinutes(lastBus);
  if (isNaN(start) || isNaN(end)) return [];
  // 막차가 "00:20"처럼 자정을 넘겨 기록된 노선은 end가 start보다 작게
  // 파싱된다. 다음 날로 넘어간 것으로 보고 24시간을 더해 보정한다.
  if (end <= start) end += 24 * 60;
  const avg = Math.max(1, Math.round((info.min + info.max) / 2));
  const times: string[] = [];
  let current = start;
  while (current <= end) {
    const h = Math.floor(current / 60) % 24;
    const m = current % 60;
    times.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
    current += avg;
  }
  return times;
}

/**
 * 시간표 각 칸의 "이미 지난 시각 / 다음 출발" 여부를 계산합니다.
 *
 * 시각을 그냥 분으로 바꿔 지금과 비교하면 자정을 넘겨 운행하는 노선에서
 * 어긋난다. 막차가 "00:20"이면 그 값은 20분이라 새벽이 아닌 이상 늘 "아직
 * 안 옴"으로 뜨고, 반대로 0시 10분에 열어보면 그날 낮의 모든 시각이 아직
 * 안 온 것으로 보인다. 목록은 첫차부터 순서대로이므로, 시각이 앞 시각보다
 * 크게 작아지는 지점을 자정으로 보고 24시간을 더해 하나의 연속된 시간축으로
 * 편 뒤 비교한다.
 *
 * 단순히 "작아지면 자정"으로 보지 않고 12시간 이상 뒤로 뛴 경우만 자정으로
 * 인정한다 — 원본 시간표가 정렬돼 있지 않을 때 그 뒤 전부가 다음 날로
 * 밀리는 걸 막는다.
 */
function markSchedule(times: string[], nextWindowMin: number, now = new Date()) {
  const DAY = 24 * 60;
  let offset = 0;
  let prev = -1;

  const minutes = times.map((time) => {
    const m = parseTimeToMinutes(time);
    if (Number.isNaN(m)) return NaN;
    if (prev !== -1 && prev - m > 12 * 60) offset += DAY;
    prev = m;
    return m + offset;
  });

  // 지금 시각도 같은 축에 올린다. 자정을 넘긴 운행이 있고 지금이 첫차보다
  // 이르면, 지금은 어제 시작한 운행의 연장선(+24시간) 위에 있는 것이다.
  const first = minutes.find((m) => !Number.isNaN(m));
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const nowOnAxis =
    offset > 0 && first !== undefined && nowMin < first ? nowMin + DAY : nowMin;

  return times.map((time, i) => {
    const dep = minutes[i];
    if (Number.isNaN(dep)) return { time, isPast: false, isNext: false };
    return {
      time,
      isPast: dep < nowOnAxis,
      isNext: dep >= nowOnAxis && dep <= nowOnAxis + nextWindowMin,
    };
  });
}

function DispatchScheduleModal({
  route,
  onClose,
}: {
  route: Route;
  onClose: () => void;
}) {
  const timetable = useMemo(
    () => generateTimetable(route.firstBus, route.lastBus, route.interval),
    [route.firstBus, route.lastBus, route.interval]
  );
  const intervalInfo = parseInterval(route.interval);

  const [realSchedule, setRealSchedule] = useState<BisTimeInfo | null>(null);
  const [realStatus, setRealStatus] = useState<"loading" | "success" | "unavailable">("loading");

  useEffect(() => {
    let cancelled = false;
    setRealStatus("loading");
    setRealSchedule(null);

    fetchBisTimeInfo(route.id).then((data) => {
      if (cancelled) return;
      if (data) {
        setRealSchedule(data);
        setRealStatus("success");
      } else {
        setRealStatus("unavailable");
      }
    });

    return () => {
      cancelled = true;
    };
  }, [route.id]);

  

  return (
    <>
        <div className="flex items-center justify-between px-5 py-4 border-b border-line">
          <div className="flex items-center gap-2">
            <Clock className="w-5 h-5 text-brand" aria-hidden="true" />
            <h2 className="text-title text-ink">배차시간</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="닫기"
            className="press relative p-1.5 rounded-full active:bg-canvas before:content-[''] before:absolute before:-inset-1.5"
          >
            <X className="w-5 h-5 text-muted" />
          </button>
        </div>

        <div className="px-5 py-4 border-b border-line">
          <div className="flex items-center gap-2 mb-3">
            {/* route.name은 "본선104"라 그대로 쓰면 번호가 두 번 나오고
                분류와 번호가 한 단어로 붙는다. 노선 상세 제목과 같은 표기로
                맞춘다 — 같은 노선이 화면마다 다르게 보이면 안 된다. */}
            <span className="text-body-strong font-bold text-ink">{route.number}번</span>
            <span className="text-caption text-muted">
              {getRouteCategory(route.name)}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="bg-canvas rounded-tile p-3 text-center">
              <div className="flex items-center justify-center mb-1">
                <Calendar className="w-3.5 h-3.5 text-faint" aria-hidden="true" />
              </div>
              <p className="text-micro font-medium text-muted mb-0.5">첫차</p>
              <p className="text-body font-bold text-ink tabular-nums">{route.firstBus}</p>
            </div>
            <div className="bg-canvas rounded-tile p-3 text-center">
              <div className="flex items-center justify-center mb-1">
                <Calendar className="w-3.5 h-3.5 text-faint" aria-hidden="true" />
              </div>
              <p className="text-micro font-medium text-muted mb-0.5">막차</p>
              <p className="text-body font-bold text-ink tabular-nums">{route.lastBus}</p>
            </div>
            <div className="bg-canvas rounded-tile p-3 text-center">
              <div className="flex items-center justify-center mb-1">
                <Clock className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
              </div>
              <p className="text-micro font-medium text-muted mb-0.5">배차간격</p>
              <p className="text-body font-bold text-brand tabular-nums">{route.interval}</p>
            </div>
          </div>
          {intervalInfo && (
            <p className="text-caption text-muted mt-3 text-center">
              {intervalInfo.min}분 ~ {intervalInfo.max}분 간격으로 운행합니다
            </p>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {realStatus === "loading" && (
            <div className="grid grid-cols-4 gap-2">
              {Array.from({ length: 8 }).map((_, i) => (
                <LoadingSkeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          )}

          {realStatus === "success" && realSchedule && (
            <>
              <h3 className="text-body-strong text-ink mb-3 flex items-center gap-1.5">
                <Navigation className="w-4 h-4 text-brand" aria-hidden="true" />
                실제 배차시간표
                <span className="inline-flex items-center h-5 px-2 rounded-full bg-brand-soft text-brand text-micro ml-1">
                  공식 데이터
                </span>
              </h3>
              <div className="grid grid-cols-4 gap-2">
                {markSchedule(realSchedule.times, intervalInfo?.min ?? 15).map(
                  ({ time, isPast, isNext }, i) => {
                  const cls = isNext
                    ? "bg-brand-fill text-white font-bold"
                    : isPast
                    ? "bg-canvas text-faint"
                    : "bg-canvas text-ink";
                  return (
                    <div
                      key={time + "-" + i}
                      className={"py-2 rounded-tile text-center text-body tabular-nums transition-colors " + cls}
                    >
                      {time}
                    </div>
                  );
                })}
              </div>
              {realSchedule.note && (
                <p className="text-caption text-muted mt-4 whitespace-pre-line">{realSchedule.note}</p>
              )}
              {realSchedule.satSkip && (
                <p className="text-caption text-muted mt-2">토요일 미운행: {realSchedule.satSkip}</p>
              )}
              {realSchedule.holidaySkip && (
                <p className="text-caption text-muted mt-1">일요일(공휴일) 미운행: {realSchedule.holidaySkip}</p>
              )}
            </>
          )}

          {realStatus === "unavailable" && (
            <>
              <h3 className="text-body-strong text-ink mb-3 flex items-center gap-1.5">
                <Navigation className="w-4 h-4 text-brand" aria-hidden="true" />
                예상 출발 시간표
              </h3>
              {timetable.length > 0 ? (
                <div className="grid grid-cols-4 gap-2">
                  {markSchedule(timetable, intervalInfo?.min ?? 15).map(
                    ({ time, isPast, isNext }, i) => {
                    const cls = isNext
                      ? "bg-brand-fill text-white font-bold"
                      : isPast
                      ? "bg-canvas text-faint"
                      : "bg-canvas text-ink";
                    return (
                      <div
                        key={time + "-" + i}
                        className={"py-2 rounded-tile text-center text-body tabular-nums transition-colors " + cls}
                      >
                        {time}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-8">
                  <Clock className="w-8 h-8 text-faint mb-2" aria-hidden="true" />
                  <p className="text-body text-muted">배차간격 정보가 없어</p>
                  <p className="text-body text-muted">시간표를 생성할 수 없어요</p>
                </div>
              )}
              {timetable.length > 0 && (
                <p className="text-caption text-muted mt-4 text-center">
                  배차간격을 기준으로 한 예상 시간표로, 실제와 다를 수 있어요
                </p>
              )}
            </>
          )}
        </div>
    </>
  );
}
