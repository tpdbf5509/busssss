import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  MapPin,
  Footprints,
  Bus,
  X,
  Navigation,
  ArrowUpDown,
  SearchX,
  LocateFixed,
  Loader2,
  AlertTriangle,
  ChevronDown,
} from "lucide-react";
import { useApp } from "@/store/appContext";
import { searchStations } from "@/services/stationService";
import { findNearbyGroup } from "@/services/nearbyStationService";
import { StationCoordsUnavailableError } from "@/api/jeonju";
import type { NearbyMapStation } from "@/components/NearbyMap";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import {
  directRouteKey,
  fetchLiveArrivals,
  findDirectRoutes,
  MAX_LIVE_ARRIVALS,
  type DirectRouteResult,
  type LiveArrival,
} from "@/services/directRouteService";
import { useNextStopNames } from "@/hooks/useNextStopNames";
import { heroArrivalView } from "@/lib/heroArrival";
import type { ReliabilityState } from "@/lib/reliability";
import { headsignLabel } from "@/lib/routeLabel";
import {
  destinationGroup,
  POPULAR_DESTINATIONS,
  type PopularDestination,
} from "@/lib/popularDestinations";
import { isArrivalStale } from "@/lib/arrivalFreshness";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { isMainRoute } from "@/lib/routeCategory";
import {
  groupLabel,
  groupStationsByName,
  isSameGroup,
  splitStationsOneByOne,
  type StationGroup,
} from "@/lib/directRoutes";
import { distanceMeters, formatDistance, type LatLng } from "@/lib/geo";
import {
  getCurrentLocation,
  locationFailureMessage,
  LocationError,
  POOR_ACCURACY_M,
} from "@/lib/geolocation";
import { showToast } from "@/lib/toastStore";
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  RouteBadge,
  TAB_TITLE_CLASS,
} from "@/components/ui";

type Field = "from" | "to";
type LoadStatus = "idle" | "loading" | "success" | "error";

type StepIconKind = "walk" | "bus" | "pin";

type RouteStep = {
  title: string;
  detail: string;
  icon: StepIconKind;
};

const MAX_FAVORITE_CHIPS = 6;

// 단계 아이콘은 DESIGN.md 6장 아이콘 타일과 같은 brand 20px이다. 예전에는
// 종류마다 아이콘 색(초록·파랑·주황·빨강)을 달리했는데, 4단계에서 원색을
// 걷어내며 한 색으로 맞췄다. 종류는 아이콘 모양(걷기·버스·핀)과 단계
// 제목 글자로 구분한다 — 색만으로 구분하지 않는다는 원칙에도 맞다.
function StepIcon({ type }: { type: StepIconKind }) {
  const base = "w-5 h-5 text-brand";
  switch (type) {
    case "walk":
      return <Footprints className={base} aria-hidden="true" />;
    case "bus":
      return <Bus className={base} aria-hidden="true" />;
    case "pin":
      return <MapPin className={base} aria-hidden="true" />;
  }
}

// 연한 색 배경을 종류별로 다르게 쓰면 아이콘 색과 겹쳐 톤온톤이 된다.
// 4단계부터는 아이콘이 모두 brand라, 배경도 6장 아이콘 타일의
// brand-soft 하나로 통일한다(종류마다 다른 틴트를 쓰지 않는 원칙은 그대로).
const STEP_ICON_BG = "bg-brand-soft";

/**
 * 결과 한 줄을 단계로 풀어 쓴다. 보여 주는 값은 전부 DB에서 온 실제 값이다.
 * 좌표가 없어 걷는 시간, 버스 이동 시간은 알 수 없으니 쓰지 않는다
 * (지어낸 시간은 안 된다. CLAUDE.md 4장).
 */
function buildSteps(result: DirectRouteResult, walk: string): RouteStep[] {
  const { route, boardStation, alightStation, stopCount } = result;
  const boardDetail = [
    walk,
    boardStation.arsId ? `정류장번호 ${boardStation.arsId}` : "",
    route.end ? `${route.end} 방면` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return [
    {
      title: `${boardStation.name} 정류장으로 이동`,
      detail: boardDetail,
      icon: "walk",
    },
    {
      title: `${route.number}번 버스 탑승`,
      detail: route.start && route.end ? `${route.start} → ${route.end}` : "",
      icon: "bus",
    },
    {
      title: `${stopCount}정거장 이동`,
      detail: "",
      icon: "bus",
    },
    {
      title: `${alightStation.name}에서 하차`,
      detail: alightStation.arsId ? `정류장번호 ${alightStation.arsId}` : "",
      icon: "pin",
    },
  ];
}

/**
 * 현재 위치에서 승차 정류장까지 직선거리 글. 걷는 길을 모르므로 시간으로 바꾸지
 * 않는다(lib/geo.ts). 현재 위치로 출발하지 않았거나 좌표가 없으면 빈 글자다.
 */
function walkDistanceLabel(origin: LatLng | undefined, result: DirectRouteResult): string {
  const { lat, lng } = result.boardStation;
  if (!origin || lat == null || lng == null) return "";
  const text = formatDistance(distanceMeters(origin, { lat, lng }));
  return text ? `현재 위치에서 직선 약 ${text}` : "";
}

/* 길찾기는 값을 이어서 지켜보지 않아 지연을 판정하지 않는다. 상태만 가린다. */
const NO_RELIABILITY: ReliabilityState = { source: "realtime", delayed: false };

/**
 * 결과 줄 오른쪽의 도착 칸. 홈 "다른 즐겨찾기" 행과 같은 두 줄(시간 / 정거장)이고
 * 상태 판단도 같은 함수(heroArrivalView)를 쓴다. 어느 상태든 높이가 같다.
 */
function LiveArrivalCell({ arrival }: { arrival: LiveArrival | undefined }) {
  if (arrival === undefined) {
    return (
      <span role="status" className="block">
        <span className="sr-only">도착 정보 확인 중</span>
        <span className="h-6 flex items-center justify-end">
          <LoadingSkeleton className="h-4 w-12" />
        </span>
        <span className="h-4.5 flex items-center justify-end">
          <LoadingSkeleton className="h-3 w-10" />
        </span>
      </span>
    );
  }
  const failed = arrival === "failed";
  const { state, minutes, stopsAway } = heroArrivalView(
    failed ? null : arrival,
    failed ? "error" : arrival ? "success" : "empty",
    NO_RELIABILITY,
  );
  const stops = stopsAway == null ? null : Math.round(stopsAway);
  const soon = state === "arriving" || (minutes != null && minutes <= 3);

  const [top, bottom] =
    state === "normal"
      ? [`${minutes}분`, stops ? `${stops}정거장 전` : ""]
      : state === "arriving"
        ? ["곧 도착", stops ? `${stops}정거장 전` : ""]
        : state === "stopsOnly"
          ? [`${stops}정거장`, "시간 확인 중"]
          : state === "atOrigin"
            ? ["출발 전", "기점 대기"]
            : [state === "error" ? "연결 실패" : "버스 없음", ""];

  // 알려 줄 시간이 없으면 한 줄이다. 두 줄일 때와 같은 높이 가운데에 둔다.
  if (state === "error" || state === "empty") {
    return (
      <span className="h-[2.625rem] flex items-center justify-end text-caption text-muted whitespace-nowrap">
        {top}
      </span>
    );
  }

  return (
    <>
      <span
        className={`h-6 flex items-center justify-end whitespace-nowrap tabular-nums text-body-strong ${
          soon ? "text-brand" : "text-ink"
        }`}
      >
        {top}
      </span>
      <span className="h-4.5 flex items-center justify-end text-caption text-muted tabular-nums whitespace-nowrap">
        {bottom}
      </span>
    </>
  );
}

// 지도는 "근처 정류장"을 찾은 뒤에만 쓰므로 그때 처음 불러온다(첫 화면 번들에
// 넣지 않는다). 받기에 실패해도 화면 전체가 깨지지 않고 아래 목록만 남게 한다.
// 실패 원인은 작은 글씨로 함께 보여 준다. 폰에서는 개발자 도구를 못 열어서, 화면
// 캡처만으로 원인을 알 수 있게 하기 위해서다.
function MapUnavailable({ error }: { error?: Error }) {
  return (
    <div className="h-[11.5rem] flex flex-col items-center justify-center gap-2 bg-canvas px-6 text-center">
      <p className="text-caption text-muted">지도를 표시하지 못했어요</p>
      {error && (
        <p className="w-full break-words text-caption text-faint select-text">
          {error.name}: {error.message}
        </p>
      )}
    </div>
  );
}

const NearbyMap = lazy(() =>
  import("@/components/NearbyMap").catch((error: unknown) => ({
    default: () => (
      <MapUnavailable error={error instanceof Error ? error : new Error(String(error))} />
    ),
  })),
);

/** 검색 목록의 둘째 줄: "30602 · 다음 ○○". 버스 탭 정류장 검색과 같은 꼴이다. */
function suggestionCaption(group: StationGroup, nextStops: ReadonlyMap<string, string>): string {
  const station = group.stations[0];
  const next = station ? nextStops.get(station.id) : undefined;
  return (
    [station?.arsId, next && `다음 ${next}`].filter(Boolean).join(" · ") || "정류장번호 없음"
  );
}

export function RouteScreen() {
  const { state } = useApp();

  const [fromGroup, setFromGroup] = useState<StationGroup | null>(null);
  const [toGroup, setToGroup] = useState<StationGroup | null>(null);
  const [fromText, setFromText] = useState("");
  const [toText, setToText] = useState("");
  const [active, setActive] = useState<Field | null>(null);
  const [locating, setLocating] = useState(false);

  const [suggestions, setSuggestions] = useState<StationGroup[]>([]);
  const [suggestStatus, setSuggestStatus] = useState<LoadStatus>("idle");
  const [suggestRetry, setSuggestRetry] = useState(0);

  const [results, setResults] = useState<DirectRouteResult[]>([]);
  const [resultStatus, setResultStatus] = useState<LoadStatus>("idle");
  const [resultRetry, setResultRetry] = useState(0);
  /** 단계를 펼친 결과. 처음에는 모두 접혀 있다. */
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  // 키가 없으면 아직 부르는 중이거나 부르지 않은 줄이다. null은 오는 버스가 없음,
  // "failed"는 연결하지 못해 모르는 줄이다.
  const [arrivals, setArrivals] = useState<Record<string, LiveArrival>>({});

  const activeText = active === "from" ? fromText : toText;
  const activeGroup = active === "from" ? fromGroup : toGroup;
  // 고른 정류장 이름이 그대로 들어 있는 칸은 "다시 고르는 중"이 아니다.
  // 글자를 고쳐 쓰기 시작해야 검색 목록을 띄운다.
  const typing = active !== null && activeText.trim() !== "" && activeText !== (activeGroup ? groupLabel(activeGroup) : undefined);

  // 정류장 검색. 입력이 멈춘 뒤 300ms에 한 번만 부른다.
  useEffect(() => {
    if (!typing) return;
    const q = activeText.trim();
    let cancelled = false;
    setSuggestStatus("loading");
    const t = setTimeout(() => {
      searchStations(q)
        .then((list) => {
          if (cancelled) return;
          setSuggestions(splitStationsOneByOne(list));
          setSuggestStatus("success");
        })
        .catch(() => {
          if (cancelled) return;
          setSuggestions([]);
          setSuggestStatus("error");
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [typing, activeText, suggestRetry]);

  const sameStop = !!fromGroup && !!toGroup && isSameGroup(fromGroup, toGroup);
  const ready = !!fromGroup && !!toGroup && !sameStop;

  // 출발·도착이 모두 정해지면 자동으로 직행 경로를 찾는다. 경로 요청은 고를 때
  // 한 번뿐이다(findDirectRoutes의 요청 수 설명 참고). 도착 정보만 아래에서
  // 따로 갱신한다.
  useEffect(() => {
    setArrivals({});
    setExpandedKey(null);
    if (!fromGroup || !toGroup || sameStop) {
      setResults([]);
      setResultStatus("idle");
      return;
    }
    let cancelled = false;
    setResults([]);
    setResultStatus("loading");
    findDirectRoutes(fromGroup.stations, toGroup.stations)
      .then((list) => {
        if (cancelled) return;
        setResults(list);
        setResultStatus("success");
      })
      .catch(() => {
        if (cancelled) return;
        setResults([]);
        setResultStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [fromGroup, toGroup, sameStop, resultRetry]);

  // 승차 정류장 도착 정보. 결과를 보고 있는 동안 20초마다 다시 받는다. 예전에는
  // 한 번만 받아서, 결과를 켜 둔 채 기다리면 옛 시간이 그대로 남았다.
  const showsResults = !typing && ready && resultStatus === "success" && results.length > 0;
  const arrivalsAtRef = useRef<number | null>(null);
  useAutoRefresh(showsResults ? results.map(directRouteKey).join(",") : null, (isCancelled) => {
    if (isArrivalStale(arrivalsAtRef.current, Date.now())) {
      arrivalsAtRef.current = null;
      setArrivals({});
    }
    void fetchLiveArrivals(results, isCancelled, (key, info) => {
      arrivalsAtRef.current = Date.now();
      setArrivals((prev) => ({ ...prev, [key]: info }));
    });
  });

  // 출발 묶음에 정류장이 여럿이면 노선마다 타는 곳이 다를 수 있다. 그때만 줄에 적는다.
  const severalBoardStops = new Set(results.map((r) => r.boardStation.name)).size > 1;

  // 이름이 같은 길 양쪽 정류장을 가르는 "다음 ○○". 버스 탭 정류장 검색과 같다.
  const nextStopNames = useNextStopNames(
    typing && suggestStatus === "success"
      ? suggestions.flatMap((g) => (g.stations[0] ? [g.stations[0].id] : []))
      : [],
  );

  const favoriteNames = useMemo(() => {
    const names: string[] = [];
    for (const fav of state.favorites) {
      const name = fav.type === "station" ? fav.name : fav.type === "stop_route" ? fav.stopName : "";
      if (name && !names.includes(name)) names.push(name);
      if (names.length >= MAX_FAVORITE_CHIPS) break;
    }
    return names;
  }, [state.favorites]);

  const setGroup = (field: Field, group: StationGroup | null) =>
    field === "from" ? setFromGroup(group) : setToGroup(group);
  const setText = (field: Field, text: string) =>
    field === "from" ? setFromText(text) : setToText(text);

  const pickGroup = (field: Field, group: StationGroup) => {
    setGroup(field, group);
    setText(field, groupLabel(group));
    setActive(null);
  };

  const handleInput = (field: Field, value: string) => {
    setText(field, value);
    const current = field === "from" ? fromGroup : toGroup;
    if (current && value !== groupLabel(current)) setGroup(field, null);
  };

  const clearField = (field: Field) => {
    setGroup(field, null);
    setText(field, "");
    setActive(field);
  };

  const swap = () => {
    setFromGroup(toGroup);
    setToGroup(fromGroup);
    setFromText(toText);
    setToText(fromText);
    setActive(null);
  };

  // 즐겨찾기 알약은 이름만 알고 있어서, 이름으로 정류장을 찾아
  // 이름이 같은 묶음을 고른다. 정확히 같은 이름이 없으면 글자만 채우고 검색
  // 목록에서 고르게 한다.
  const selectByName = async (name: string, field: Field) => {
    setText(field, name);
    setGroup(field, null);
    setActive(field);
    try {
      const groups = groupStationsByName(await searchStations(name));
      const exact = groups.find((g) => isSameGroup(g, { name, stations: [] }));
      if (exact) pickGroup(field, exact);
    } catch {
      showToast("정류장을 불러오지 못했어요", "error");
    }
  };

  // 인기 목적지는 부르는 이름이 실제 정류장 이름과 달라, 내릴 정류장 이름을 따로
  // 적어 두고 바로 고른다(lib/popularDestinations).
  const selectDestination = async (destination: PopularDestination) => {
    setText("to", destination.label);
    setGroup("to", null);
    setActive(null);
    try {
      const group = destinationGroup(destination, await searchStations(destination.query));
      if (group) pickGroup("to", group);
      else {
        // 정류장 이름이 바뀐 때다. 검색 목록에서 직접 고르게 한다.
        setText("to", destination.query);
        setActive("to");
      }
    } catch {
      setText("to", "");
      showToast("정류장을 불러오지 못했어요", "error");
    }
  };

  // 누른 순간의 위치를 한 번만 받아 근처 정류장을 출발 후보로 삼는다.
  const startFromCurrentLocation = async () => {
    if (locating) return;
    setLocating(true);
    try {
      const origin = await getCurrentLocation();
      const group = await findNearbyGroup(origin);
      if (group) pickGroup("from", group);
      else showToast("가까운 정류장을 찾지 못했어요 (500m 안)", "info");
    } catch (error) {
      // 실패 알림이라 error 종류로 띄운다(기본값 success는 초록 체크가 붙는다).
      showToast(
        error instanceof LocationError
          ? locationFailureMessage(error.reason)
          : error instanceof StationCoordsUnavailableError
          ? "근처 정류장 데이터를 아직 준비하지 못했어요"
          : "근처 정류장을 불러오지 못했어요",
        "error",
      );
    } finally {
      setLocating(false);
    }
  };

  const showLocationButton = active === "from" || (!fromGroup && active === null);

  const locationButton = (
    <button
      type="button"
      onClick={() => void startFromCurrentLocation()}
      disabled={locating}
      className="select-none touch-manipulation w-full min-h-12 rounded-card border border-line bg-surface px-4 flex items-center gap-4 text-left text-body-strong text-ink active:bg-canvas disabled:opacity-60 press"
    >
      {locating ? (
        <Loader2 className="w-5 h-5 text-brand animate-spin" aria-hidden="true" />
      ) : (
        <LocateFixed className="w-5 h-5 text-brand" aria-hidden="true" />
      )}
      {locating ? "현재 위치 찾는 중" : "현재 위치에서 출발"}
    </button>
  );

  const favoriteTarget: Field = active ?? (fromGroup ? "to" : "from");

  const pillClass =
    "relative select-none touch-manipulation h-10 rounded-full bg-surface border border-line px-4 text-body text-ink active:bg-brand-soft press before:content-[''] before:absolute before:inset-x-0 before:-inset-y-0.5";

  const renderField = (field: Field) => {
    const value = field === "from" ? fromText : toText;
    const isFrom = field === "from";
    return (
      <div className="relative">
        <span
          className="absolute left-4 top-1/2 -translate-y-1/2 flex w-4 justify-center pointer-events-none"
          aria-hidden="true"
        >
          {isFrom ? (
            <span className="h-3 w-3 rounded-full border-2 border-brand" />
          ) : (
            <MapPin className="w-4 h-4 text-brand" />
          )}
        </span>
        <input
          type="text"
          value={value}
          onChange={(e) => handleInput(field, e.target.value)}
          onFocus={() => setActive(field)}
          placeholder={isFrom ? "출발 정류장" : "도착 정류장"}
          aria-label={isFrom ? "출발 정류장" : "도착 정류장"}
          className="w-full h-12 bg-transparent pl-12 pr-24 text-base text-ink placeholder:text-faint focus:outline-none"
        />
        {value && (
          <button
            type="button"
            onClick={() => clearField(field)}
            aria-label={isFrom ? "출발 정류장 지우기" : "도착 정류장 지우기"}
            /* 보이는 원 24px, ::before로 사방 10px씩 넓혀 누르는 영역 44px. */
            className="press select-none touch-manipulation absolute right-4 top-1/2 -translate-y-1/2 p-2 rounded-full active:bg-line before:content-[''] before:absolute before:-inset-2.5"
          >
            <X className="w-4 h-4 text-faint" />
          </button>
        )}
      </div>
    );
  };

  // 근처 정류장으로 출발을 정했을 때 안내 카드(지도 + 목록)에 보여 줄 요약.
  // 정류장 좌표는 이 묶음에만 있고, 가까운 순으로 담겨 있어 첫 정류장이 가장
  // 가깝다. 번호(rank)는 지도 번호표와 목록이 같다. 거리는 직선거리다.
  const nearbyFrom = (() => {
    const origin = fromGroup?.origin;
    if (!fromGroup || !origin) return null;
    const items = fromGroup.stations.flatMap((st, i) =>
      st.lat == null || st.lng == null
        ? []
        : [
            {
              id: st.id,
              name: st.name,
              arsId: st.arsId,
              rank: i + 1,
              lat: st.lat,
              lng: st.lng,
              distance: formatDistance(distanceMeters(origin, { lat: st.lat, lng: st.lng })),
            },
          ],
    );
    if (items.length === 0) return null;
    // 기기가 알려 준 오차 반경. 크면 내 위치가 아닐 수 있다는 안내를 붙인다.
    const accuracy = origin.accuracy;
    return {
      origin,
      items,
      closest: items[0],
      accuracyLabel: accuracy != null ? formatDistance(Math.ceil(accuracy / 10) * 10) : "",
      poorAccuracy: accuracy != null && accuracy > POOR_ACCURACY_M,
    };
  })();

  const showShortcuts = !nearbyFrom || active === "to";

  // "현재 위치" 묶음은 출발로만 쓴다. 바꾸면 도착 칸에 들어가 버리므로 바꾸기를 숨긴다.
  const hasText = (fromText !== "" || toText !== "") && !fromGroup?.origin;

  return (
    <div className="h-full flex flex-col overflow-hidden bg-canvas">
      {/* 버스/알림과 같은 공통 얇은 헤더(DESIGN.md 8장). canvas 바탕, 제목 줄은
          안전영역 + 3.5rem, 아래 선 없음. 부제는 홈의 "전주시 ▾"처럼 제목 위
          작은 글씨다. 그러면 탭을 오갈 때 검은 제목이 같은 높이에 있다(5단계
          사용자 확인). 결과 목록은 아래 별도 스크롤 상자라 헤더 밑으로 비치지
          않는다. */}
      <header className="bg-canvas px-4 pt-safe-0 pb-4 shrink-0">
        <div className="h-14 flex items-center">
          {/* 제목 높이는 버스·마이와 같다(ui.tsx TAB_TITLE_CLASS). */}
          <h1 className={TAB_TITLE_CLASS}>길찾기</h1>
        </div>

        {/* 출발·도착 두 칸을 한 판(흰 면 + 1px line)에 묶고 칸 사이를 1px 선으로
            나눈다. 제목 아래 간격은 홈·버스·마이와 같은 15px(mt-2)이다.
            바꾸기 버튼은 두 칸 사이 선 위, 지우기(X)에서 떨어진 자리에 둔다. */}
        <div className="relative mt-2 bg-surface border border-line rounded-card focus-within:ring-2 focus-within:ring-brand transition-shadow">
          {renderField("from")}
          <div className="h-px bg-line ml-12 mr-4" aria-hidden="true" />
          {renderField("to")}

          {hasText && (
            <button
              type="button"
              onClick={swap}
              aria-label="출발과 도착 바꾸기"
              /* 보이는 원 32px, ::before로 넓혀 누르는 영역 44px. */
              className="press select-none touch-manipulation absolute right-14 top-1/2 -translate-y-1/2 h-8 w-8 rounded-full bg-surface border border-line flex items-center justify-center active:bg-canvas before:content-[''] before:absolute before:-inset-1.5"
            >
              <ArrowUpDown className="w-4 h-4 text-muted" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      {/* 좌우 16px. 아래 pb-4 + App 스크롤 영역의 0.5rem = 하단 탭 위 24px. */}
      <div data-scroll-root className="flex-1 overflow-y-auto overscroll-none px-4 pb-4">
        {/* 1) 정류장 이름을 치는 중: 검색 결과에서 고른다 */}
        {typing && active && (
          <>
            {active === "from" && <div className="mb-2">{locationButton}</div>}
            {suggestStatus === "loading" && (
              <div className="space-y-2" role="status" aria-label="정류장 검색 중">
                <LoadingSkeleton className="h-14" />
                <LoadingSkeleton className="h-14" />
                <LoadingSkeleton className="h-14" />
              </div>
            )}
            {suggestStatus === "error" && (
              <ErrorState onRetry={() => setSuggestRetry((n) => n + 1)} />
            )}
            {suggestStatus === "success" && suggestions.length === 0 && (
              <EmptyState
                icon={SearchX}
                title="검색 결과가 없어요"
                subtitle="정류장 이름을 다시 확인해 주세요"
              />
            )}
            {suggestStatus === "success" && suggestions.length > 0 && (
              /* 버스 탭 검색 결과와 같은 문법: 한 판 + 구분선. */
              <div className="bg-surface rounded-card border border-line overflow-hidden divide-y divide-line">
                {suggestions.map((group) => (
                  <button
                    key={group.stations[0]?.id ?? group.name}
                    type="button"
                    onClick={() => pickGroup(active, group)}
                    className="w-full min-h-16 px-4 py-2 text-left select-none touch-manipulation press-row active:bg-canvas"
                  >
                    <p className="text-body-strong leading-snug text-ink line-clamp-2 break-keep [overflow-wrap:anywhere]">
                      {group.name}
                    </p>
                    <p className="mt-0 text-caption text-muted truncate tabular-nums">
                      {suggestionCaption(group, nextStopNames)}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {/* 2) 출발·도착이 모두 정해졌고 입력 중이 아닐 때: 결과 */}
        {!typing && sameStop && (
          <EmptyState
            icon={Navigation}
            title="출발과 도착이 같아요"
            subtitle="다른 정류장을 골라 주세요"
          />
        )}

        {!typing && ready && resultStatus === "loading" && (
          <div className="space-y-2" role="status" aria-label="경로 찾는 중">
            <LoadingSkeleton className="h-28" />
            <LoadingSkeleton className="h-28" />
          </div>
        )}

        {!typing && ready && resultStatus === "error" && (
          <ErrorState onRetry={() => setResultRetry((n) => n + 1)} />
        )}

        {!typing && ready && resultStatus === "success" && results.length === 0 && (
          <EmptyState
            icon={SearchX}
            title="직행 버스가 없어요"
            subtitle="갈아타야 하는 경로는 아직 찾지 못해요"
          />
        )}

        {showsResults && (
          <div>
            {/* 섹션 제목(Body-strong, ink)과 내용 사이 8px(6장). */}
            <p className="text-body-strong text-ink mb-2">
              직행 버스 {results.length}개
            </p>
            <ul className="space-y-2">
              {results.map((result, index) => {
                const key = directRouteKey(result);
                const expanded = key === expandedKey;
                const walk = walkDistanceLabel(fromGroup?.origin, result);
                const steps = expanded ? buildSteps(result, walk) : [];

                return (
                  <li
                    key={key}
                    className={`bg-surface rounded-card border overflow-hidden ${
                      expanded ? "border-brand" : "border-line"
                    }`}
                  >
                    {/* 접힌 한 줄에 노선 번호, 방면, 정거장 수, 도착 시간이 다 있다. 예전에는
                        첫 결과가 저절로 펼쳐져 화면을 다 차지해서 다른 노선과 견주기
                        어려웠고, 제목은 위 두 칸과 같은 "출발 → 도착"을 되풀이했다. */}
                    <button
                      type="button"
                      onClick={() => setExpandedKey(expanded ? null : key)}
                      aria-expanded={expanded}
                      className="w-full min-h-16 px-4 py-2 flex items-center gap-4 text-left select-none touch-manipulation press-row active:bg-canvas"
                    >
                      <RouteBadge
                        number={result.route.number}
                        isMain={isMainRoute(result.route.name)}
                      />
                      <span className="flex-1 min-w-0">
                        <span className="block text-body-strong leading-snug text-ink line-clamp-2 break-keep [overflow-wrap:anywhere]">
                          {headsignLabel(result.route)}
                        </span>
                        <span className="block text-caption text-muted tabular-nums">
                          {result.stopCount}정거장 이동
                        </span>
                        {(walk || severalBoardStops) && (
                          <span className="block text-caption text-muted truncate tabular-nums">
                            {result.boardStation.name} 승차
                          </span>
                        )}
                        {walk && (
                          <span className="block text-caption text-muted tabular-nums">
                            {walk.replace("현재 위치에서 ", "")}
                          </span>
                        )}
                      </span>
                      {index < MAX_LIVE_ARRIVALS && (
                        <span className="w-16 shrink-0 text-right">
                          <LiveArrivalCell arrival={key in arrivals ? arrivals[key] : undefined} />
                        </span>
                      )}
                      <ChevronDown
                        className={`w-4 h-4 shrink-0 text-muted transition-transform duration-normal ${
                          expanded ? "rotate-180" : ""
                        }`}
                        aria-hidden="true"
                      />
                    </button>

                    {expanded && (
                      /* 행마다 아래 선을 그리고 마지막만 지우는 방식이었다. divide-y는
                         첫 행 위와 마지막 행 아래에 선을 넣지 않아 그 예외가 필요 없다. */
                      <ol className="divide-y divide-line border-t border-line">
                        {steps.map((step, idx) => (
                          <li key={idx} className="flex gap-4 px-4 py-4">
                            <div className="flex flex-col items-center">
                              {/* 단계 아이콘 타일 40px, 모서리 12px(8장). */}
                              <div
                                className={`h-10 w-10 rounded-tile flex items-center justify-center shrink-0 ${STEP_ICON_BG}`}
                              >
                                <StepIcon type={step.icon} />
                              </div>
                              {idx < steps.length - 1 && (
                                <div className="w-0.5 flex-1 min-h-3 bg-line mt-2" aria-hidden="true" />
                              )}
                            </div>
                            <div className="flex-1 min-w-0 pt-2">
                              <p className="text-body-strong text-ink break-keep [overflow-wrap:anywhere]">
                                <span className="text-brand mr-2">{idx + 1}</span>
                                {step.title}
                              </p>
                              {step.detail && (
                                <p className="mt-0 text-caption text-muted">
                                  {step.detail}
                                </p>
                              )}
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="mt-4 text-caption text-muted">
              정거장이 적은 순서예요.
              {results.length > MAX_LIVE_ARRIVALS &&
                ` 도착 시간은 위 ${MAX_LIVE_ARRIVALS}개만 보여 드려요.`}{" "}
              걷는 시간과 갈아타는 경로는 아직 계산하지 않아요.
            </p>
          </div>
        )}

        {/* 3) 아직 고르는 중: 즐겨찾기·인기 목적지 알약과 안내 */}
        {!typing && !sameStop && !ready && (
          <>
            {/* 아래 묶음과 다른 일이라 섹션 간격(32px)을 띄운다. */}
            {showLocationButton && <div className="mb-8">{locationButton}</div>}
            {/* 근처 정류장으로 출발을 정했으면 안내 카드(지도 + 목록)가 화면의
                위쪽을 쓴다. 알약은 도착 칸을 눌렀을 때만 보여 준다. */}
            {showShortcuts && favoriteNames.length > 0 && (
              <>
                <p className="text-body-strong text-ink mb-2">
                  즐겨찾기 정류장
                </p>
                {/* 알약 높이 40px + 위아래 2px씩 넓혀 누르는 영역 44px. 줄 사이
                    8px 안에서 이웃 줄과 겹치지 않는다. */}
                <div className="flex flex-wrap gap-2 mb-8">
                  {favoriteNames.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => void selectByName(name, favoriteTarget)}
                      className={pillClass}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </>
            )}

            {showShortcuts && (
              <>
                <p className="text-body-strong text-ink mb-2">
                  인기 목적지
                </p>
                <div className="flex flex-wrap gap-2 mb-8">
                  {POPULAR_DESTINATIONS.map((dest) => (
                    <button
                      key={dest.label}
                      type="button"
                      onClick={() => void selectDestination(dest)}
                      className={pillClass}
                    >
                      {dest.label}
                    </button>
                  ))}
                </div>
              </>
            )}

            {nearbyFrom ? (
              /* 출발칸이 "근처 정류장"이라고만 보이면 어디를 찾았는지 알 수 없다.
                 지도에 내 위치와 근처 정류장을 번호로 찍고, 아래에 같은 번호로
                 이름·정류장 번호·직선거리를 말한 뒤 남은 일(도착 고르기)을 알린다.
                 걷는 시간은 말하지 않는다(CLAUDE.md 5-1장). */
              <div className="bg-surface rounded-card border border-line overflow-hidden">
                {/* 지도에서 예외가 나도 안내 문구와 정류장 목록은 남긴다. */}
                <ErrorBoundary fallback={(error) => <MapUnavailable error={error} />}>
                <Suspense fallback={<LoadingSkeleton className="h-[11.5rem] rounded-none" />}>
                  <NearbyMap
                    origin={nearbyFrom.origin}
                    stations={nearbyFrom.items.map(
                      (it): NearbyMapStation => ({
                        id: it.id,
                        name: it.name,
                        rank: it.rank,
                        lat: it.lat,
                        lng: it.lng,
                      }),
                    )}
                  />
                </Suspense>
                </ErrorBoundary>
                <div className="px-4 pt-4 pb-2">
                  <p className="text-body-strong text-ink">
                    근처 정류장 {nearbyFrom.items.length}곳을 찾았어요
                  </p>
                  <p className="mt-0 text-caption text-muted">
                    가장 가까운 곳은 {nearbyFrom.closest.name}
                  </p>
                  <p className="text-caption text-muted tabular-nums">
                    약 {nearbyFrom.closest.distance}
                    {nearbyFrom.accuracyLabel && <> · 위치 오차 약 {nearbyFrom.accuracyLabel}</>}
                  </p>
                </div>
                {nearbyFrom.poorAccuracy && (
                  /* 오차가 크면 이 기기가 알려 준 위치가 실제 내 위치와 다를 수 있다.
                     틀린 위치를 맞는 것처럼 보여 주지 않고, 다시 받아 보게 한다. */
                  <div className="mx-4 mt-4 rounded-xl border border-line bg-canvas px-4 py-2 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 mt-0 shrink-0 text-delay" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-caption text-ink">
                        내 위치와 다를 수 있어요. 이 기기가 정확한 위치를 주지 못하고 있어요.
                      </p>
                      <button
                        type="button"
                        onClick={() => void startFromCurrentLocation()}
                        disabled={locating}
                        className="select-none touch-manipulation mt-0 min-h-11 text-body-strong text-brand disabled:opacity-60"
                      >
                        {locating ? "위치 찾는 중" : "위치 다시 찾기"}
                      </button>
                    </div>
                  </div>
                )}
                <ul className="mt-2 pb-2">
                  {nearbyFrom.items.map((it) => (
                    <li key={it.id} className="flex items-center gap-4 px-4 py-2">
                      <span
                        className="h-6 w-6 shrink-0 rounded-md bg-brand-fill text-caption font-bold tabular-nums text-white flex items-center justify-center"
                        aria-hidden="true"
                      >
                        {it.rank}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-body font-semibold text-ink truncate">{it.name}</p>
                        {it.arsId && (
                          <p className="text-caption text-muted tabular-nums">{it.arsId}</p>
                        )}
                      </div>
                      <span className="shrink-0 text-caption text-muted tabular-nums">
                        약 {it.distance}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              /* 알림 빈 상태와 비슷한 안내 카드 */
              <div className="bg-surface rounded-card border border-line p-8 text-center">
                <div className="mx-auto mb-4 h-14 w-14 rounded-full bg-canvas flex items-center justify-center">
                  <Navigation className="w-7 h-7 text-faint" aria-hidden="true" />
                </div>
                <p className="text-body-strong text-ink mb-0">
                  출발과 도착 정류장을 골라 주세요
                </p>
                <p className="text-caption text-muted">
                  갈아타지 않고 갈 수 있는
                  <br />
                  버스와 정거장 수를 알려드려요
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
