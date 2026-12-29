import { useState, useMemo, useEffect, useRef, type ReactNode } from "react";
import { Search, X, Star, Bus as BusIcon, Clock, Calendar, ChevronDown } from "lucide-react";
import { useAsync } from "@/hooks/useAsync";
import { useBusLocations } from "@/hooks/useBusLocations";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { isArrivalStale } from "@/lib/arrivalFreshness";
import { useApp } from "@/store/appContext";
import { fetchAllRoutes, fetchStopsForRoute, fetchRoutesForStop } from "@/services/routeService";
import { fetchBisTimeInfo, type BisTimeInfo } from "@/api/jeonjuBis";
import type { Route, BusStop } from "@/types/route";
import type { Favorite } from "@/types";
import {
  LoadingSkeleton,
  ErrorState,
  EmptyState,
  ReliabilityChip,
  RouteBadge,
  BackButton,
  SegmentPill,
  TAB_TITLE_CLASS,
} from "@/components/ui";
import { AppHeader } from "@/components/AppHeader";
import { Overlay } from "@/components/Overlay";
import { ScreenStack } from "@/components/ScreenStack";
import { LongList } from "@/components/LongList";
import { arrivalMinutesFromSeconds } from "@/lib/formatArrival";
import { showToast } from "@/lib/toastStore";
import type { Station } from "@/types/route";
import { MapPin } from "lucide-react";
import { resolveRouteId } from "@/services/arrivalService";
import { searchStations, fetchRoutesForStation, stripCityPrefix, type StationRoute } from "@/services/stationService";
import { parseInterval, parseTimeToMinutes } from "@/lib/interval";
import { markSchedule } from "@/lib/scheduleGrid";
import { departuresToday } from "@/lib/serviceSchedule";
import { hasInterval, headsignLabel, originLabel, serviceHoursLabel } from "@/lib/routeLabel";
import { smoothScrollTo } from "@/lib/smoothScroll";
import { useNextStopNames } from "@/hooks/useNextStopNames";
import { useSlowLoading } from "@/hooks/useSlowLoading";
import { removeFavoriteWithUndo } from "@/store/removeFavorite";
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

/** 버스 탭 안에서 연 화면. 검색 위에 차례로 쌓이고, 뒤로 가면 하나씩 걷힌다. */
type OpenScreen = { kind: "route"; route: Route } | { kind: "station"; station: Station };

/** 두 칸 전환 알약의 글자. 고른 칸은 흰 알약 + 파란 굵은 글자다. */
const segmentClass = (selected: boolean) =>
  `relative flex-1 h-8 rounded-full text-body press select-none touch-manipulation before:content-[''] before:absolute before:inset-x-0 before:-inset-y-2 ${
    selected ? "text-brand font-semibold" : "text-ink"
  }`;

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
  /* 예전에는 고른 정류장과 노선을 하나씩만 들고 있어서 정류장 → 노선 한 방향으로만
     갈 수 있었다. 노선 상세에서 정류장을 열 수 있게 되면서, 온 길을 차례로 쌓아 두고
     뒤로 가기가 바로 앞 화면으로 돌아가게 한다. */
  const [opened, setOpened] = useState<OpenScreen[]>([]);
  const top = opened[opened.length - 1];
  const selectedRoute = top?.kind === "route" ? top.route : null;
  /* 홈·딥링크가 고른 노선이나 정류장으로 바로 열린 화면인지. 이때는 버스 탭 자체가 미끄러져
     들어오는 중이라, 안에서 또 움직이면 두 번 겹쳐 보인다. 사용자가 이 화면 안에서 움직이면
     꺼진다. */
  const [openedFromOutside, setOpenedFromOutside] = useState(false);
  const { state, dispatch } = useApp();
  

  const [stations, setStations] = useState<Station[]>([]);
  const [stationStatus, setStationStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [stationRetry, setStationRetry] = useState(0);
  /* 검색했을 때만 "다음 ○○"를 붙인다. 전체 목록(약 2,600개)에는 요청이 너무 늘어난다. */
  const nextStopNames = useNextStopNames(
    query.trim() && stationStatus === "success" ? stations.map((s) => s.id) : [],
  );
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
     노선을 여는 곳이 검색 결과 클릭, 정류장 상세에서 노선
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
      setOpened([{ kind: "route", route: target }]);
    }
    onConsumeInitialRouteRef.current?.();
  }, [initialRouteId, routes]);
    // 홈 정류장 즐겨찾기 → 정류장 상세로 바로 이동
    useEffect(() => {
      if (!initialStation?.id) return;
      setSearchTab("station");
      setOpenedFromOutside(true);
      setOpened([
        {
          kind: "station",
          station: {
            id: initialStation.id,
            name: initialStation.name,
            arsId: initialStation.arsId ?? "",
            lat: null,
            lng: null,
          },
        },
      ]);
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
    }, [query, searchTab, stationRetry]);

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
      removeFavoriteWithUndo(dispatch, state.favorites, existing);
    } else {
      const favorite: Favorite = {
        id: `fav-route-${route.id}`,
        type: "route",
        name: `${route.number}번`,
        label: route.number,
        refId: route.id,
      };
      dispatch({ type: "ADD_FAVORITE", favorite });
      showToast("즐겨찾기에 추가했어요", "success");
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
    removeFavoriteWithUndo(dispatch, state.favorites, existing);
  } else {
    const favorite: Favorite = {
      id: `fav-station-${station.id}`,
      type: "station",
      name: station.name,
      label: station.arsId || "정류장",
      refId: station.id,
    };
    dispatch({ type: "ADD_FAVORITE", favorite });
    showToast("즐겨찾기에 추가했어요", "success");
  }
};

  const open = (screen: OpenScreen) => {
    setOpenedFromOutside(false);
    setOpened((prev) => {
      /* 정류장과 노선을 번갈아 누르며 같은 두 화면이 끝없이 쌓이지 않게, 바로 앞 화면을
         다시 열면 뒤로 가기와 같게 한다. */
      const before = prev[prev.length - 2];
      const returning =
        (screen.kind === "route" && before?.kind === "route" && before.route.id === screen.route.id) ||
        (screen.kind === "station" &&
          before?.kind === "station" &&
          stripCityPrefix(before.station.id) === stripCityPrefix(screen.station.id));
      return returning ? prev.slice(0, -1) : [...prev, screen];
    });
  };
  const openRoute = (route: Route) => open({ kind: "route", route });
  const openStation = (station: Station) => open({ kind: "station", station });
  const goBack = () => {
    setOpenedFromOutside(false);
    setOpened((prev) => prev.slice(0, -1));
  };

  /* 검색이 맨 바깥이고, 연 순서대로 안쪽 화면이다. 들어가면 오른쪽에서 들어오고 뒤로 가면
     반대로 나간다(ScreenStack). 같은 화면이 두 번 쌓일 수 있어 순서를 이름에 넣는다. */
  const view = {
    screen: !top
      ? "search"
      : top.kind === "route"
        ? `${opened.length}-route-${top.route.id}`
        : `${opened.length}-station-${top.station.id}`,
    order: opened.length,
  };

  const content = top?.kind === "route" ? (
    <RouteDetail route={top.route} onBack={goBack} onSelectStation={openStation} />
  ) : top?.kind === "station" ? (
    <StationDetail station={top.station} onBack={goBack} onSelectRoute={openRoute} />
  ) : (
    <div className="h-full flex flex-col overflow-hidden bg-canvas">
            {/* 공통 얇은 헤더(DESIGN.md 8장): canvas 바탕, 제목 줄은 안전영역 +
                3.5rem(홈 헤더와 같은 높이), 제목은 Title, 아래 1px 선 없음.
                예전에는 흰 바탕 + 아래 선 + 최소 4rem 윗여백(pt-safe-16)이었다.
                전환 알약과 검색창은 제목 줄 아래, 같은 canvas 판 안에 둔다.
                목록은 아래 별도 스크롤 상자라 헤더 밑으로 비쳐 들어오지 않는다. */}
            <header className="bg-canvas px-4 pt-safe-0 pb-4 shrink-0">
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
              <div className="relative flex bg-line rounded-full p-2 mt-2 mb-2">
                <SegmentPill second={searchTab === "station"} />
                <button
                  onClick={() => {
                    setSearchTab("route");
                    setQuery("");
                  }}
                  /* 알약 높이 32px(h-8), 틀 안쪽 여백 8px(p-2)이라 틀 높이는 48px이다.
                     투명한 ::before로 위아래 8px씩 넓혀 누르는 영역은 48px이고,
                     여백과 같은 값이라 틀 밖으로 나가지 않는다. */
                  className={segmentClass(searchTab === "route")}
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
                     안쪽 여백(p-2)과 같은 값이라 틀 밖으로는 나가지 않는다. */
                  className={segmentClass(searchTab === "station")}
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
                  className="w-full pl-10 pr-10 h-12 bg-surface border border-line rounded-full text-base text-ink placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-brand transition-shadow"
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

            {/* 좌우 16px(6장 화면 여백). 아래 pb-4 + App 스크롤 영역이 남기는
                0.5rem = 마지막 카드와 하단 탭 사이 24px. */}
            <div data-scroll-root className="flex-1 overflow-y-auto overscroll-none px-4 pb-4">
        {searchTab === "route" && (
          <>
            {status === "loading" && (
              /* 결과 목록과 같은 모양(한 판 + 구분선, 같은 행 높이)으로 깔아야
                 값이 들어올 때 목록이 튀지 않는다. */
              <div className="bg-surface rounded-card border border-line overflow-hidden divide-y divide-line">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="min-h-16 px-4 py-2 flex items-center gap-4">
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
                    className="w-full min-h-16 px-4 py-2 text-left cursor-pointer flex items-center gap-4 select-none touch-manipulation press-row active:bg-canvas"
                  >
                    {/* 검색 결과는 여러 노선을 스크롤하며 비교하는 화면이라 한 항목의
                        높이가 중요하다. 진한 색 배지에 번호만 넣고 글은 두 줄로 둔다.
                        연한 배지 + 세 줄 배치를 써 봤으나 사용자 요청으로 되돌렸다
                        (DESIGN.md 12장). 분선은 색과 화면 읽기용 글자로 구분한다.
                        번호가 길면 배지가 옆으로 늘어난다(번호를 "…"로 자르지 않는다). */}
                    <span
                      className={`min-w-12 h-9 px-2 rounded-tile flex items-center justify-center shrink-0 text-white ${
                        isMainRoute(route.name) ? "bg-route-main" : "bg-route-branch"
                      }`}
                    >
                      <span className="text-body-strong font-bold tabular-nums whitespace-nowrap">
                        {route.number}
                      </span>
                      <span className="sr-only">{getRouteCategory(route.name)}</span>
                    </span>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 text-body-strong min-w-0">
                        <span className="text-ink truncate">
                          {route.start || "기점 정보 없음"}
                        </span>
                        <span className="text-faint shrink-0" aria-hidden="true">→</span>
                        <span className="text-ink truncate">
                          {route.end || "종점 정보 없음"}
                        </span>
                      </div>
                      <p className="mt-0 text-caption text-muted tabular-nums truncate">
                        {serviceHoursLabel(route)}
                      </p>
                    </div>

                    <button
                      onClick={(e) => toggleFavorite(route, e)}
                      aria-label={isFavorited(route.id) ? "즐겨찾기에서 빼기" : "즐겨찾기에 추가"}
                      /* 별은 행(노선 이동) 안에 있는 다른 동작이라 눌리는 영역이
                         행보다 우선해야 한다. 오른쪽은 판이 overflow-hidden이라
                         12px 밖에 여유가 없어(실측) 8px만 넓히고 모자란 만큼을
                         행 안쪽(왼쪽 12px)으로 가져온다. */
                      className="press relative p-2 -m-1 rounded-full active:bg-canvas shrink-0 before:content-[''] before:absolute before:-inset-y-2.5 before:-left-3 before:-right-2"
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
                  <div key={i} className="min-h-16 px-4 py-2 flex items-center gap-4">
                    <LoadingSkeleton className="w-9 h-9 rounded-tile shrink-0" />
                    <LoadingSkeleton className="h-4 flex-1" />
                  </div>
                ))}
              </div>
            )}
            {stationStatus === "error" && (
              <ErrorState
                title="정류장 목록을 불러오지 못했어요"
                onRetry={() => setStationRetry((n) => n + 1)}
              />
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
                    className="w-full min-h-16 px-4 py-2 flex items-center gap-4 cursor-pointer select-none touch-manipulation press-row active:bg-canvas"
                  >
                    <span className="w-9 h-9 rounded-tile bg-brand-soft flex items-center justify-center shrink-0">
                      <MapPin className="w-4.5 h-4.5 text-brand" aria-hidden="true" />
                      <span className="sr-only">정류장</span>
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-body-strong leading-snug text-ink line-clamp-2 break-keep [overflow-wrap:anywhere]">
                        {station.name}
                      </p>
                      {/* 길 양쪽 정류장은 이름이 같다. 번호만으로는 어느 쪽인지 알 수
                          없어 다음 정류장을 붙인다. 번호를 앞에 두어 이름이 길어도 잘리지 않고,
                          다음 정류장이 늦게 와도 번호 자리와 줄 높이가 그대로다. */}
                      <p className="text-caption text-muted mt-0 truncate tabular-nums">
                        {station.arsId && <span className="sr-only">정류장번호 </span>}
                        {[
                          station.arsId,
                          nextStopNames.has(station.id) && `다음 ${nextStopNames.get(station.id)}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <button
                      onClick={(e) => toggleStationFavorite(station, e)}
                      aria-label={isStationFavorited(station.id) ? "즐겨찾기에서 빼기" : "즐겨찾기에 추가"}
                      /* 위와 같은 이유로 오른쪽은 6px만, 왼쪽은 10px 넓힌다. */
                      className="press relative p-2 rounded-full active:bg-canvas before:content-[''] before:absolute before:-inset-y-2 before:-left-2.5 before:-right-1.5"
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

/** B1. 정류장에 오는 버스 한 장. 도착 목록에서 재사용합니다. */
function StationRouteCard({
  sr,
  isFavorited,
  isAdding,
  onSelect,
  onToggleFavorite,
}: {
  sr: StationRoute;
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
  // "곧 도착" 옆에 "0정거장"은 같은 말이라 쓰지 않는다.
  const stopsLabel =
    minutes != null && sr.arrprevstationcnt != null && sr.arrprevstationcnt > 0
      ? `${sr.arrprevstationcnt}정거장`
      : "";

  // 근거가 없으면 흐리게 물러나고, 3분 이하면 브랜드 색으로 끌어올린다.
  const etaTone = !hasLiveInfo
    ? "text-faint"
    : timeLabel === "곧 도착" || (minutes != null && minutes <= 3)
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
        className="w-full text-left flex items-center gap-4 select-none touch-manipulation press-row active:bg-canvas rounded-card py-4 pl-4 pr-12"
      >
        {/* 즐겨찾기인지는 오른쪽 별이 말한다. 예전에는 배지 모서리에도 작은 별을
            겹쳐 같은 뜻을 두 번 보였다. */}
        <RouteBadge number={sr.routeNo} isMain={sr.category === "본선"} size="lg" />

        <div className="flex-1 min-w-0">
          {/* 배지가 이미 노선 번호를 크게 들고 있어서, 여기에 "104번"을 또 쓰면
              가장 진한 글자가 아무 정보도 더하지 않는다. 이 버스가 어디로
              가는지를 넣는다. 방향을 못 찾은 경우에만 노선 번호로 돌아간다. */}
          <p className="text-body-strong text-ink truncate">
            {sr.route.end ? headsignLabel(sr.route) : `${sr.routeNo}번`}
          </p>

          {/* 도착 줄. 높이를 고정해 로딩 -> 값 -> 오류 사이에 카드 높이가
              변하지 않게 한다(20초마다 갱신된다). 예전 26px 숫자(px라 큰 글씨를
              따라가지 않았다)는 5장 "목록의 도착 분" Title로 바꿨다. 높이도
              rem(h-6 = Title 한 줄)이라 큰 글씨에서 함께 커진다. */}
          <div className="mt-0 flex items-baseline gap-2 min-w-0 h-6">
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

/** 정류장 도착 목록의 제목 줄. 불러오는 중에도 같은 높이를 지킨다. */
function ArrivalListHeader({ children }: { children?: ReactNode }) {
  return <div className="h-6 flex items-center justify-between gap-4">{children}</div>;
}

/**
 * 정류장 번호. 노선 상세나 이름을 바꾼 옛 즐겨찾기에서 열면 번호를 모르고 들어온다.
 * 그때만 같은 이름의 정류장을 한 번 찾아 채운다. 못 찾으면 번호 없이 둔다.
 */
function useStationNumber(station: Station): string {
  const [found, setFound] = useState<{ id: string; arsId: string } | null>(null);
  useEffect(() => {
    if (station.arsId) return;
    let cancelled = false;
    searchStations(station.name)
      .then((list) => {
        const match = list.find((s) => stripCityPrefix(s.id) === stripCityPrefix(station.id));
        if (!cancelled && match) setFound({ id: station.id, arsId: match.arsId });
      })
      .catch(() => {
        // 번호는 보조 정보라 실패해도 화면은 그대로 쓴다.
      });
    return () => {
      cancelled = true;
    };
  }, [station.id, station.name, station.arsId]);
  return station.arsId || (found?.id === station.id ? found.arsId : "");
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

  const [allRetry, setAllRetry] = useState(0);
  const arsId = useStationNumber(station);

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
  const refreshArrivals = useAutoRefresh(detailTab === "arrival" ? station.id : null, (isCancelled) => {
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
  }, [detailTab, station.id, allRetry]);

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
      removeFavoriteWithUndo(dispatch, state.favorites, existing);
      return;
    }

    setAddingRouteNo(sr.routeNo);

    try {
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
          appRouteId: sr.route.id,
          stopName: station.name,
          routeNumber: sr.routeNo,
        },
      });

      showToast("즐겨찾기에 추가했어요", "success");
    } catch {
      showToast("즐겨찾기 추가에 실패했어요", "error");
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
      removeFavoriteWithUndo(dispatch, state.favorites, existing);
      return;
    }

    setAddingRouteNo(route.number);

    try {
      const tagoRouteId = await resolveRouteId(route);

      if (!tagoRouteId) {
        showToast("이 노선은 아직 실시간 도착정보를 지원하지 않아요", "info");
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

      showToast("즐겨찾기에 추가했어요", "success");
    } catch {
      showToast("즐겨찾기 추가에 실패했어요", "error");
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

  const slowArrivals = useSlowLoading(status === "loading");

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
    // 맨 아래 pb-4: App 스크롤 영역이 남기는 0.5rem과 더해 하단 탭 위 24px.
    <div className="bg-canvas pb-4">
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

            {arsId && (
              <p className="text-caption text-muted">
                정류장번호 {arsId}
              </p>
            )}
          </div>
      </AppHeader>

      {/* 탭. 버스 검색의 노선/정류장 전환과 같은 모양(8장): line 틀 + 흰 알약.
          누르는 영역도 같다: 알약 37px을 위아래 4px씩 넓혀 45px(5단계에서 3px → 4px). */}
      <div className="px-4 pt-2">
        <div className="relative flex bg-line rounded-full p-2">
          <SegmentPill second={detailTab === "all"} />
          <button
            onClick={() => setDetailTab("arrival")}
            className={segmentClass(detailTab === "arrival")}
          >
            실시간 도착
          </button>

          <button
            onClick={() => setDetailTab("all")}
            className={segmentClass(detailTab === "all")}
          >
            전체 경유노선
          </button>
        </div>
      </div>

      <div className="px-4 pt-4">

        {/* ========================= */}
        {/* 실시간 도착 탭 */}
        {/* ========================= */}

        {detailTab === "arrival" && (
          <>
            {status === "loading" && (
              /* 완성된 목록과 같은 모양(제목 줄 + 카드)으로 깔아야 값이 들어올 때
                 목록이 튀지 않는다. 줄마다 실제 카드와 같은 높이의 자리를 잡는다:
                 방향 줄(Body-strong 한 줄 = 1.5em), 도착 줄(h-6). */
              <div className="space-y-2">
                <ArrivalListHeader>
                  {slowArrivals && (
                    <p className="text-body text-muted animate-fade-in" role="status">
                      도착 정보 확인 중
                    </p>
                  )}
                </ArrivalListHeader>
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="bg-surface rounded-card border border-line py-4 pl-4 pr-12 flex items-center gap-4"
                  >
                    <LoadingSkeleton className="w-14 h-14 rounded-tile shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="text-body-strong h-[1.5em] flex items-center">
                        <LoadingSkeleton className="h-4 w-[7.5rem]" />
                      </div>
                      <div className="mt-0 h-6 flex items-center">
                        <LoadingSkeleton className="h-5 w-[5.5rem]" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {status === "error" && (
              <ErrorState
                title="도착 정보를 불러오지 못했어요"
                onRetry={refreshArrivals}
              />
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
              <div className="space-y-2">
                {/* 이 목록의 값은 모두 실시간이라 표시를 위에 한 번만 둔다. 예전에는
                    카드마다 "실시간" 칩이 되풀이됐다. */}
                <ArrivalListHeader>
                  <h2 className="text-body-strong text-ink">
                    오는 버스 {routesWithInfo.length}개
                  </h2>
                  <ReliabilityChip kind="live" />
                </ArrivalListHeader>
                {heroRoutes.length > 0 && (
                  <>
                    {heroRoutes.map((sr) => (
                        <StationRouteCard
                          key={sr.routeId}
                          sr={sr}
                          isFavorited={isArrivalFavorited(sr)}
                          isAdding={addingRouteNo === sr.routeNo}
                          onSelect={() => onSelectRoute(sr.route)}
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
                        isFavorited={isArrivalFavorited(sr)}
                        isAdding={addingRouteNo === sr.routeNo}
                        onSelect={() => onSelectRoute(sr.route)}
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
                    className="press relative w-full flex items-center justify-center gap-2 pt-2 pb-2 text-caption text-muted active:text-ink before:content-[''] before:absolute before:inset-x-0 before:-inset-y-2"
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
                  <div key={i} className="min-h-16 px-4 py-2 flex items-center gap-4">
                    <LoadingSkeleton className="w-14 h-9 rounded-tile shrink-0" />
                    <LoadingSkeleton className="h-4 flex-1" />
                    <LoadingSkeleton className="h-4 w-4 rounded-full shrink-0" />
                  </div>
                ))}
              </div>
            )}

            {allStatus === "error" && (
              <ErrorState
                title="경유 노선을 불러오지 못했어요"
                onRetry={() => setAllRetry((n) => n + 1)}
              />
            )}

            {allStatus === "success" &&
              allViaRoutes.length === 0 && (
                <EmptyState
                  icon={BusIcon}
                  title="경유 노선이 없어요"
                  subtitle="이 정류장에 서는 노선을 찾지 못했어요"
                />
              )}

            {allStatus === "success" &&
              allViaRoutes.length > 0 && (
                <div className="bg-surface rounded-card border border-line overflow-hidden divide-y divide-line">
                  {allViaRoutes.map((route) => (
                    <div
                      key={route.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectRoute(route)}
                      onKeyDown={(e) => e.key === "Enter" && onSelectRoute(route)}
                      className="w-full min-h-16 px-4 py-2 text-left flex items-center gap-4 cursor-pointer select-none touch-manipulation press-row active:bg-canvas"
                    >
                      {/* 노선 검색 결과와 같은 배지와 읽는 순서다. */}
                      <RouteBadge number={route.number} isMain={isMainRoute(route.name)} />

                      <div className="flex-1 min-w-0">
                        <p className="text-body-strong leading-snug text-ink line-clamp-2 break-keep [overflow-wrap:anywhere]">
                          {headsignLabel(route)}
                        </p>
                        <p className="mt-0 text-caption text-muted truncate">
                          {originLabel(route)}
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
                          /* 검색 결과의 별과 같은 이유·같은 값(오른쪽 여유 16px). */
                          className="press relative p-2 -m-1 shrink-0 rounded-full active:bg-canvas touch-manipulation before:content-[''] before:absolute before:-inset-y-2.5 before:-left-3 before:-right-2"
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
                  ))}
                </div>
              )}
          </>
        )}
      </div>
    </div>
  );
}

function RouteDetail({
  route,
  onBack,
  onSelectStation,
}: {
  route: Route;
  onBack: () => void;
  onSelectStation: (station: Station) => void;
}) {
  const { data: stops, status, retry } = useAsync(() => fetchStopsForRoute(route.id), [route.id]);
  const { state, dispatch } = useApp();
  const [showSchedule, setShowSchedule] = useState(false);
  const {
    data: buses,
    status: busStatus,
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

const toggleStopFavorite = async (stop: BusStop) => {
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
    removeFavoriteWithUndo(dispatch, state.favorites, existing);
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
      showToast("이 정류장은 아직 실시간 도착정보를 지원하지 않아요", "info");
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
    showToast("즐겨찾기에 추가했어요", "success");
  } catch {
    showToast("즐겨찾기 추가에 실패했어요", "error");
  } finally {
    setAddingStopId(null);
  }
};

  /* 버스가 서 있는 정류장을 위에 모아 보여 주고, 누르면 그 줄로 내려간다. 정류장이
     수십 개라 버스가 아래쪽에 있으면 첫 화면에서 보이지 않았다. */
  const stopRowRefs = useRef(new Map<number, HTMLLIElement>());
  const scrollToStop = (index: number) => {
    const row = stopRowRefs.current.get(index);
    const scroller = row?.closest<HTMLElement>("[data-scroll-root]");
    if (!row || !scroller) return;
    // 위쪽은 붙어 있는 헤더가 가리므로 화면 가운데쯤에 오게 한다.
    const offset = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const target = scroller.scrollTop + offset - scroller.clientHeight / 2;
    smoothScrollTo(
      scroller,
      Math.max(0, Math.min(target, scroller.scrollHeight - scroller.clientHeight)),
    );
  };
  const busStops = [...busesByStopIndex.entries()].sort((a, b) => a[0] - b[0]);
  

 
  return (
    // 맨 아래 pb-4: App 스크롤 영역이 남기는 0.5rem과 더해 하단 탭 위 24px.
    <div className="bg-canvas pb-4">
      {/* 얇은 헤더(정류장 상세와 같음): canvas 바탕, 제목 줄 안전영역 + 3.5rem,
          아래 선 없음, sticky. 예전에는 흰 바탕 + 아래 선 + pt-safe-14였다.
          운행 정보 줄과 배차시간 버튼은 예전처럼 헤더 안에 함께 붙어 있다. */}
      <AppHeader
        lower={
          <>
            {/* 값이 없는 항목은 라벨만 남아 "-" 하나가 줄 끝에 떠 있었다.
                있는 것만 쓴다. */}
            <p className="mt-0 text-caption text-muted tabular-nums">
              {[serviceHoursLabel(route), route.distance !== "-" && route.distance]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <button
              onClick={() => setShowSchedule(true)}
              /* 파랑은 이 앱에서 "곧 온다"는 뜻이다. 보조 동작인 이 버튼이
                 파란 글씨를 쓰면 도착 시간과 같은 무게로 읽힌다. 예전에는 회색
                 면으로 내렸고, canvas 헤더 위인 지금은 흰 면 + 1px line + ink
                 글자로 낮춘다(검색창과 같은 full 모서리). */
              className="press relative mt-4 w-full flex items-center justify-center gap-2 h-12 bg-surface border border-line text-ink rounded-full text-body font-semibold active:bg-canvas select-none touch-manipulation before:content-[''] before:absolute before:inset-x-0 before:-inset-y-0.5"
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
            <h1 className="flex items-baseline gap-2 text-title text-ink">
              {route.number}번
              <span className="text-caption text-muted">
                {getRouteCategory(route.name)}
              </span>
            </h1>
            {/* 가는 곳을 앞에 둔다. 이름이 길면 뒤의 기점이 잘린다. */}
            <p className="text-caption text-muted truncate">
              {headsignLabel(route)} · {originLabel(route)}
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
                removeFavoriteWithUndo(dispatch, state.favorites, existing);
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
                showToast("즐겨찾기에 추가했어요", "success");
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
      <div className="px-4 pt-2 min-h-[1.125rem] flex items-center gap-2">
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
          {busStatus === "error" && "버스 위치를 불러오지 못했어요"}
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

      {busStops.length > 0 && stops && (
        <section className="pt-4">
          <h2 className="px-4 text-body-strong text-ink mb-2">버스가 있는 정류장 {busStops.length}곳</h2>
          <ul className="flex gap-2 overflow-x-auto scrollbar-hide px-4">
            {busStops.map(([index, list]) => (
              <li key={index} className="shrink-0">
                <button
                  type="button"
                  onClick={() => scrollToStop(index)}
                  aria-label={`${stops[index].name}, 버스 ${list.length}대. 목록에서 위치 보기`}
                  className="press min-h-12 max-w-[14rem] px-4 py-2 rounded-tile bg-surface border border-line flex items-center gap-2 text-left select-none touch-manipulation active:bg-canvas"
                >
                  <BusIcon className="w-4 h-4 text-live-icon shrink-0" aria-hidden="true" />
                  <span className="text-body text-ink truncate">{stops[index].name}</span>
                  {list.length > 1 && (
                    <span className="text-caption text-muted tabular-nums shrink-0">{list.length}대</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="px-4 pt-4">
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
          <ol>
            {stops.map((stop, stopIndex) => {
              const stopBuses = busesByStopIndex.get(stopIndex) ?? [];
              const hasBus = stopBuses.length > 0;
              const favorited = isArrivalFavorited(stop);

              return (
                <li
                  key={`${stop.order}-${stop.id}`}
                  ref={(el) => {
                    if (el) stopRowRefs.current.set(stopIndex, el);
                    else stopRowRefs.current.delete(stopIndex);
                  }}
                  /* 점, 이름, 별의 가운데를 한 줄에 맞춘다. 예전에는 점에 윗여백을 따로 줘서
                     이름보다 5px 아래에 있었다. */
                  className="relative flex items-center gap-2"
                >
                  {/* 세로선은 정류장 점의 가운데(점 16px의 절반 = 0.5rem)를 지난다. 줄마다
                      나눠 그려, 이름이 두 줄이 돼도 첫 점과 마지막 점의 가운데에서 끝난다. */}
                  <span
                    aria-hidden="true"
                    className={`absolute left-[calc(0.5rem-1px)] w-0.5 bg-line ${
                      stopIndex === 0 ? "top-1/2" : "top-0"
                    } ${stopIndex === stops.length - 1 ? "bottom-1/2" : "bottom-0"}`}
                  />
                  {/* 정류장 점: 버스가 있으면 brand로 채우고(예전 밝은 파랑은
                      흰 글자 대비 3.7:1), 없으면 흰 면 + faint 테두리. */}
                  <span
                    className={`relative z-10 w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-[transform,background-color,border-color] duration-normal ${
                      hasBus ? "bg-brand border-brand scale-125" : "bg-surface border-faint scale-100"
                    }`}
                  >
                    {/* B2. 버스가 지금 이 정류장에 있다는 걸 은은한 펄스로 전달 — 장식이 아니라 실시간 상태 신호입니다 */}
                    {hasBus && (
                      <span className="absolute inset-0 rounded-full bg-brand animate-ping opacity-60" />
                    )}
                  </span>
                  {/* 이름을 누르면 정류장 화면이 열리고, 즐겨찾기는 별로만 한다. 예전에는
                      줄 전체가 즐겨찾기라, 정류장을 보려고 누르면 바로 저장됐다. */}
                  <button
                    type="button"
                    onClick={() =>
                      onSelectStation({ id: stop.id, name: stop.name, arsId: "", lat: null, lng: null })
                    }
                    className="flex-1 min-w-0 min-h-12 flex items-center gap-2 flex-wrap py-2 px-2 rounded-tile active:bg-surface press-row text-left select-none touch-manipulation"
                  >
                    <span className="text-micro font-medium text-muted tabular-nums w-5 shrink-0">
                      {stop.order}
                    </span>
                    <span className="text-body text-ink">{stop.name}</span>
                    {/* 버스 표시: brand 알약 + 흰 글자(5.2:1). 예전 밝은 파랑
                        위 10px 흰 글자는 3.7:1이었다. 글자는 Micro(rem). */}
                    {hasBus && (
                      <span
                        key={stopBuses[0].vehicleNo}
                        className="flex items-center gap-2 bg-brand-fill text-white text-micro px-2 rounded-full animate-stop-badge-in"
                      >
                        <BusIcon className="w-3 h-3" aria-hidden="true" />
                        {stopBuses[0].vehicleNo || "버스"}
                        {stopBuses.length > 1 && ` +${stopBuses.length - 1}`}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleStopFavorite(stop)}
                    disabled={addingStopId === stop.id}
                    aria-label={`${stop.name} ${favorited ? "즐겨찾기에서 빼기" : "즐겨찾기에 추가"}`}
                    className="press w-11 h-11 shrink-0 rounded-full flex items-center justify-center active:bg-surface select-none touch-manipulation"
                  >
                    {addingStopId === stop.id ? (
                      <span className="w-4 h-4 border-2 border-line border-t-brand rounded-full animate-spin" />
                    ) : (
                      <Star
                        className={`w-4 h-4 transition-colors ${
                          favorited ? "text-star fill-star" : "text-faint"
                        }`}
                      />
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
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

/** 배차 시각 칸들. 다음 출발 하나만 파랗게 채우고 "다음"이라고 적는다. */
function ScheduleGrid({ times }: { times: string[] }) {
  return (
    <div className="grid grid-cols-4 gap-2">
      {markSchedule(times).map(({ time, isPast, isNext }, i) => (
        <div
          key={time + "-" + i}
          /* 지난 시각은 muted다. 예전 faint(2.4:1)는 읽기 어려웠다. */
          className={`h-12 rounded-tile flex flex-col items-center justify-center text-body tabular-nums ${
            isNext
              ? "bg-brand-fill text-white font-bold"
              : isPast
                ? "bg-canvas text-muted"
                : "bg-canvas text-ink font-semibold"
          }`}
        >
          {isNext && <span className="text-micro leading-tight">다음</span>}
          <span className="leading-tight">{time}</span>
          {isPast && <span className="sr-only">지난 시각</span>}
        </div>
      ))}
    </div>
  );
}

/** 오늘 다니지 않는 시각. 토요일·일요일에만 있다. */
function skippedToday(schedule: BisTimeInfo, now: Date): string {
  const day = now.getDay();
  return day === 6 ? schedule.satSkip : day === 0 ? schedule.holidaySkip : "";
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
  const intervalKnown = hasInterval(route);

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

  /* 오늘 다니지 않는 시각은 표에서 뺀다. 예전에는 표에 그대로 두고 아래에만 적어서,
     일요일에 없는 22:07을 보고 기다릴 수 있었다. 첫차·막차도 오늘 표에 맞춘다. */
  const today = useMemo(() => new Date(), []);
  const todayTimes = realSchedule ? departuresToday(realSchedule, today) : [];
  const removed = realSchedule ? realSchedule.times.length - todayTimes.length : 0;
  const firstBus = removed > 0 ? (todayTimes[0] ?? "-") : route.firstBus;
  const lastBus = removed > 0 ? (todayTimes[todayTimes.length - 1] ?? "-") : route.lastBus;

  return (
    <>
        <div className="flex items-center justify-between px-4 py-4 border-b border-line">
          <div className="flex items-center gap-2">
            <Clock className="w-5 h-5 text-brand" aria-hidden="true" />
            <h2 className="text-title text-ink">배차시간</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="닫기"
            className="press relative p-2 rounded-full active:bg-canvas before:content-[''] before:absolute before:-inset-1.5"
          >
            <X className="w-5 h-5 text-muted" />
          </button>
        </div>

        <div className="px-4 py-4 border-b border-line">
          <div className="flex items-center gap-2 mb-2">
            {/* route.name은 "본선104"라 그대로 쓰면 번호가 두 번 나오고
                분류와 번호가 한 단어로 붙는다. 노선 상세 제목과 같은 표기로
                맞춘다 — 같은 노선이 화면마다 다르게 보이면 안 된다. */}
            <span className="text-body-strong font-bold text-ink">{route.number}번</span>
            <span className="text-caption text-muted">
              {getRouteCategory(route.name)}
            </span>
          </div>
          <div className={`grid gap-2 ${intervalKnown ? "grid-cols-3" : "grid-cols-2"}`}>
            <div className="bg-canvas rounded-tile p-4 text-center">
              <div className="flex items-center justify-center mb-0">
                <Calendar className="w-3.5 h-3.5 text-faint" aria-hidden="true" />
              </div>
              <p className="text-micro font-medium text-muted mb-0">첫차</p>
              <p className="text-body font-bold text-ink tabular-nums">{firstBus}</p>
            </div>
            <div className="bg-canvas rounded-tile p-4 text-center">
              <div className="flex items-center justify-center mb-0">
                <Calendar className="w-3.5 h-3.5 text-faint" aria-hidden="true" />
              </div>
              <p className="text-micro font-medium text-muted mb-0">막차</p>
              <p className="text-body font-bold text-ink tabular-nums">{lastBus}</p>
            </div>
            {/* 배차간격을 모르는 노선이 대부분이라, 모르면 칸을 뺀다. */}
            {intervalKnown && (
              <div className="bg-canvas rounded-tile p-4 text-center">
                <div className="flex items-center justify-center mb-0">
                  <Clock className="w-3.5 h-3.5 text-faint" aria-hidden="true" />
                </div>
                <p className="text-micro font-medium text-muted mb-0">배차간격</p>
                <p className="text-body font-bold text-ink tabular-nums">{route.interval}</p>
              </div>
            )}
          </div>
          {intervalInfo && (
            <p className="text-caption text-muted mt-4 text-center">
              {intervalInfo.min}분 ~ {intervalInfo.max}분 간격으로 운행합니다
            </p>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          {realStatus === "loading" && (
            <div className="grid grid-cols-4 gap-2">
              {Array.from({ length: 8 }).map((_, i) => (
                <LoadingSkeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          )}

          {realStatus === "success" && realSchedule && (
            <>
              <h3 className="text-body-strong text-ink mb-2 flex items-center gap-2">
                <Clock className="w-4 h-4 text-faint" aria-hidden="true" />
                실제 배차시간표
                <span className="inline-flex items-center h-5 px-2 rounded-full bg-brand-soft text-brand text-micro ml-2">
                  공식 데이터
                </span>
              </h3>
              {todayTimes.length > 0 ? (
                <ScheduleGrid times={todayTimes} />
              ) : (
                <p className="text-body text-muted text-center py-8">오늘은 운행하는 시각이 없어요</p>
              )}
              {removed > 0 && (
                <p className="text-caption text-ink mt-4 tabular-nums">
                  오늘({today.getDay() === 6 ? "토요일" : "일요일"})은 {skippedToday(realSchedule, today)}{" "}
                  버스가 다니지 않아 표에서 뺐어요
                </p>
              )}
              {realSchedule.note && (
                <p className="text-caption text-muted mt-4 whitespace-pre-line">{realSchedule.note}</p>
              )}
              {/* 오늘 뺀 요일은 위에서 이미 말했으므로 다른 요일만 적는다. */}
              {realSchedule.satSkip && !(removed > 0 && today.getDay() === 6) && (
                <p className="text-caption text-muted mt-2">토요일 미운행: {realSchedule.satSkip}</p>
              )}
              {realSchedule.holidaySkip && !(removed > 0 && today.getDay() === 0) && (
                <p className="text-caption text-muted mt-2">일요일(공휴일) 미운행: {realSchedule.holidaySkip}</p>
              )}
            </>
          )}

          {realStatus === "unavailable" && (
            <>
              <h3 className="text-body-strong text-ink mb-2 flex items-center gap-2">
                <Clock className="w-4 h-4 text-faint" aria-hidden="true" />
                예상 출발 시간표
              </h3>
              {timetable.length > 0 ? (
                <ScheduleGrid times={timetable} />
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
