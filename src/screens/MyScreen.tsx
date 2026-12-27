import { useState, useEffect, lazy, Suspense } from "react";
import { Capacitor } from "@capacitor/core";
import {
  ChevronRight,
  MoreHorizontal,
  MapPin,
  Pencil,
  Trash2,
  Bell,
  HelpCircle,
  LogOut,
  Type,
  Eye,
  Volume2,
  X,
  Menu,
  Smartphone,
  Clock,
  Sunrise,
  Sunset,
  Check,
  Moon,
} from "lucide-react";
import { useApp } from "@/store/appContext";
import { useAsync } from "@/hooks/useAsync";
import { fetchAllRoutes } from "@/services/routeService";
import type { Route } from "@/types/route";
import type { CommuteSlot } from "@/lib/commute";
import { favoriteRouteNumber, favoriteSubtitle, favoriteTitle } from "@/lib/favoriteDisplay";
import { isMainRoute } from "@/lib/routeCategory";
import { removeFavoriteWithUndo } from "@/store/removeFavorite";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { RouteBadge, StationBadge, Toggle, TAB_TITLE_CLASS } from "@/components/ui";
import { AppHeader } from "@/components/AppHeader";
import { Overlay } from "@/components/Overlay";
import { showToast } from "@/lib/toastStore";
import {
  currentNotificationPermission,
  initialNotificationPermission,
  permissionHelpWhere,
  requestNotificationPermission,
} from "@/services/alertMonitorService";
import { speak, stopSpeaking } from "@/lib/voiceGuide";
import { supabase } from "@/lib/supabaseClient";
import type { Favorite } from "@/types";
import {
  SETTINGS_KEY,
  applyAppearance,
  loadSettings,
  sanitizeThemeMode,
  type AppSettings,
  type ThemeMode,
} from "@/lib/appSettings";

/* 바로가기 안내 시트는 Astryx BottomSheet(끌기·움직임·키보드 코드가 커서 약 60KB gzip)를 쓰고
   즐겨찾기에서 눌러야만 보인다. 첫 화면 로딩을 무겁게 하지 않도록 누를 때 불러온다. */
const AddShortcutSheet = lazy(() =>
  import("@/components/AddShortcutSheet").then((m) => ({ default: m.AddShortcutSheet }))
);

/* 설정 읽기·붙이기는 lib/appSettings로 옮겼다. 앱을 열 때(main.tsx)도 같은
   함수로 붙여, 마이 화면에 들어가지 않아도 큰 글씨·색약 모드가 적용된다. */

/** 즐겨찾기가 가리키는 노선. 정류장 즐겨찾기거나 노선 목록을 아직 못 받았으면 undefined. */
function favoriteRoute(fav: Favorite, routes: Route[] | null | undefined): Route | undefined {
  const routeId = fav.type === "route" ? fav.refId : fav.appRouteId;
  return routeId ? routes?.find((r) => r.id === routeId) : undefined;
}

export function MyScreen() {
  const { state, dispatch } = useApp();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  /* 시트가 내려가는 동안에도 내용이 남아 있게, 고른 항목과 열림을 따로 둔다. */
  const [menuFavorite, setMenuFavorite] = useState<Favorite | null>(null);
  const [favoriteMenuOpen, setFavoriteMenuOpen] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [helpOpen, setHelpOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shortcutFavorite, setShortcutFavorite] = useState<Favorite | null>(null);
  const [shortcutOpen, setShortcutOpen] = useState(false);

  /* 즐겨찾기에 방향(기점 → 종점)을 붙이기 위해 노선 목록을 읽는다.
     fetchAllRoutes는 모듈 수준 캐시라, 홈에서 이미 받아 뒀으면 여기서
     네트워크 요청이 새로 나가지 않는다. */
  const { data: routes } = useAsync(() => fetchAllRoutes(), []);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(
    () => initialNotificationPermission()
  );

  // 앱에서는 알림 권한을 비동기로만 알 수 있어 처음 그린 뒤 실제 값으로 바꾼다.
  useEffect(() => {
    let cancelled = false;
    currentNotificationPermission().then((p) => {
      if (!cancelled) setNotifPermission(p);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  /**
   * 로그인 관문을 걷어낸 뒤로(App.tsx 참고) 대부분의 사용자는 계정이 없다.
   * 그런 사용자에게 로그아웃 메뉴를 보여주면 누를 수는 있는데 아무 일도
   * 일어나지 않아 혼란스럽다. 예전에 로그인해 둔 사용자만 보이게 한다.
   * getSession()은 저장된 세션을 읽기만 해서 네트워크를 타지 않는다.
   */
  const [hasSession, setHasSession] = useState(false);

  useEffect(() => {
    let cancelled = false;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!cancelled) setHasSession(Boolean(data.session));
      })
      .catch((err) => {
        // 세션을 못 읽으면 메뉴를 숨긴 채로 둔다. 로그아웃은 계정이 있는
        // 사용자를 위한 부가 기능이라 실패해도 앱 사용에는 지장이 없다.
        console.debug("[MyScreen] 세션 확인 실패:", err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    applyAppearance(settings);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (err) {
      console.warn("[MyScreen] 설정 저장 실패:", err);
    }
  }, [settings]);

  const updateSetting = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const startEdit = (fav: Favorite) => {
    setEditingId(fav.id);
    setEditName(favoriteTitle(fav));
  };

  /* 비워서 저장하면 붙인 이름이 지워지고 원래 정류장·노선 이름으로 돌아간다
     (withNickname). 예전에는 이름을 한 번 붙이면 되돌릴 방법이 없었다. */
  const saveEdit = () => {
    const fav = state.favorites.find((f) => f.id === editingId);
    setEditingId(null);
    // 고치지 않고 저장하면 바뀐 것이 없으니 알리지 않는다.
    if (!fav || editName.trim() === favoriteTitle(fav)) return;
    dispatch({ type: "RENAME_FAVORITE", id: fav.id, nickname: editName });
    showToast(editName.trim() ? "이름을 바꿨어요" : "원래 이름으로 되돌렸어요", "success");
  };

  const toggleCommute = (fav: Favorite, slot: CommuteSlot) => {
    const on = fav.commute !== slot;
    dispatch({ type: "SET_FAVORITE_COMMUTE", id: fav.id, slot: on ? slot : null });
    const name = slot === "morning" ? "출근" : "퇴근";
    showToast(on ? `${name} 정류장으로 정했어요` : `${name} 지정을 풀었어요`, "success");
  };

  const handleNotification = async () => {
    const ok = await requestNotificationPermission();
    setNotifPermission(ok ? "granted" : await currentNotificationPermission());
    if (ok) showToast("알림 권한이 허용되었어요", "success");
    else showToast(`알림 권한이 필요해요. ${permissionHelpWhere()}`, "error");
  };

  const notifPermissionLabel =
    notifPermission === "granted" ? "허용됨" : notifPermission === "denied" ? "거부됨" : "설정 필요";

  // window.confirm()은 iOS 홈 화면에 설치된 standalone PWA에서는 브라우저
  // 크롬이 없어 표시되지 않거나 즉시 취소된 것처럼 동작하는 WebKit 제약이
  // 있다. 이 앱의 목표가 아이폰 홈 화면 배포라 네이티브 confirm() 대신
  // 자체 확인 모달(logoutConfirmOpen)을 쓴다.
  const performLogout = async () => {
    setLogoutConfirmOpen(false);
    const { error } = await supabase.auth.signOut();
    if (error) {
      showToast("로그아웃에 실패했어요", "error");
      return;
    }
    setHasSession(false);
    showToast("로그아웃되었어요", "success");
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-canvas">
      {/* 공통 얇은 헤더(DESIGN.md 8장): canvas 바탕, 안전영역 + 3.5rem, 제목
          Title, 아래 선 없음. 예전에는 넓은 파란 머리(bg-brand-fill, pt-safe-16 +
          pb-10) 안에 프로필이 있었고 즐겨찾기 카드가 그 위로 겹쳐 올라왔다.
          4-6 "넓은 파랑 면은 히어로 하나뿐"에 맞춰 파란 면을 걷고, 프로필은
          아래 흰 카드로 옮겼다. */}

      {/* 예전에는 이 상자가 overflow-hidden이라, 큰 글씨처럼 내용이 길어지면
          아래쪽이 스크롤되지 않고 잘렸다. 세로로 스크롤되게 바꾼다. 맨 아래는
          pb-4 + App 스크롤 영역의 0.5rem = 하단 탭 위 24px. */}
      <div data-scroll-root className="flex-1 overflow-y-auto overscroll-contain pb-4">
        {/* 머리글은 스크롤 상자 안에서 위에 붙어 있다. 내리면 접히고, 접힌 만큼 아래
            내용이 더 보인다(AppHeader). 예전에는 상자 밖에 고정돼 있었다. */}
        <AppHeader rowClass="justify-between gap-4">
          {/* 제목 높이는 홈 "BUS STOP"과 같다(ui.tsx TAB_TITLE_CLASS). 설정 메뉴
              버튼은 홈의 원형 버튼처럼 제목 줄 가운데에 그대로 둔다. */}
          <h1 className={`app-header-title ${TAB_TITLE_CLASS}`}>마이</h1>
          {/* 설정 메뉴. 홈 헤더와 같은 원형 버튼(보이는 원 40px, 누르는 영역
              44px). 예전에는 파란 머리 위에 떠 있어서 Dynamic Island(59px
              안전영역)를 피하려고 top을 안전영역 기준으로 따로 계산했다
              (고정 top-14 56px이면 섬 안으로 들어갔다). 이제 헤더 줄 안에
              있어 pt-safe-0이 그 일을 한다. */}
          <div className="app-header-icon app-header-icon-end shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="설정 메뉴"
            className="relative w-10 h-10 shrink-0 rounded-full bg-surface border border-line flex items-center justify-center text-ink active:bg-canvas before:content-[''] before:absolute before:-inset-0.5 select-none touch-manipulation press"
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>
          </div>
        </AppHeader>
        <section className="px-4 pt-2">
          <div className="bg-surface rounded-card border border-line p-4 flex items-center gap-4">
            <div className="w-12 h-12 rounded-full bg-brand-soft text-brand flex items-center justify-center text-title shrink-0" aria-hidden="true">
              승
            </div>
            <div className="min-w-0">
              <p className="text-body-strong text-ink">승객님</p>
              {/* 지역은 전주시 고정이다. 모든 API가 JEONJU_CITY_CODE로 나가기
                  때문에 다른 지역을 골라도 전주 데이터만 나온다. 고를 수 있는
                  것처럼 보이지 않도록 표시 전용으로 둔다(홈 화면도 동일). */}
              <p className="flex items-center gap-2 text-caption text-muted mt-0">
                <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {state.region.sido} {state.region.sigungu}
              </p>
            </div>
          </div>
        </section>

        <section className="px-4 mt-8">
          {/* 제목은 홈 섹션과 같은 문법: 카드 위 Body-strong ink, 내용과 8px.
              예전에는 카드 안에 항목 이름보다 작고 연한 제목(12px muted + 별)을
              뒀다 — 같은 무게면 위계가 사라진다는 이유였다. 제목을 카드 밖으로
              빼면 항목과 섞이지 않아 6장 섹션 제목 크기를 그대로 쓸 수 있다. */}
          <h2 className="text-body-strong text-ink">즐겨찾기 관리</h2>
          <p className="text-caption text-muted mt-0 mb-2">누르면 이름을 바꿀 수 있어요</p>
          {/* 카드 안에서 행마다 둥근 상자를 그리고 사이를 띄우면 항목이 따로
              떠 있는 것처럼 보인다. 한 판 안에서 구분선으로만 나눈다
              (홈 화면의 즐겨찾기와 같은 문법). */}
          <div className="bg-surface rounded-card border border-line overflow-hidden">
            {state.favorites.length === 0 ? (
              <p className="text-body text-muted text-center py-6">즐겨찾기가 없어요</p>
            ) : (
              <div className="divide-y divide-line">
                {state.favorites.map((fav) => (
                  <FavoriteRow
                    key={fav.id}
                    fav={fav}
                    route={favoriteRoute(fav, routes)}
                    editing={editingId === fav.id}
                    editName={editName}
                    onEditName={setEditName}
                    onStartEdit={() => startEdit(fav)}
                    onSaveEdit={saveEdit}
                    onCancelEdit={() => setEditingId(null)}
                    onMore={() => {
                      setMenuFavorite(fav);
                      setFavoriteMenuOpen(true);
                    }}
                    commuteOn={settings.commuteSwitch}
                    onToggleCommute={(slot) => toggleCommute(fav, slot)}
                  />
                ))}
              </div>
            )}
          </div>
        </section>

        <p className="text-center text-caption text-muted pt-8">BUS STOP v1.0.0</p>
      </div>

      {/* 닫아도 지우지 않고 open만 끈다. 바로 지우면 시트가 내려가는 움직임 없이 사라진다. */}
      {shortcutFavorite && (
        <Suspense fallback={null}>
          <AddShortcutSheet
            favorite={shortcutFavorite}
            open={shortcutOpen}
            onClose={() => setShortcutOpen(false)}
          />
        </Suspense>
      )}

      <Overlay
        open={favoriteMenuOpen}
        variant="sheet"
        onDismiss={() => setFavoriteMenuOpen(false)}
        panelClass="bg-surface rounded-t-hero sm:rounded-hero w-full max-w-md pt-6 pb-4 shadow-sheet"
      >
        {menuFavorite && (
          <>
            <div className="px-4 pb-2">
              <h2 className="text-title text-ink line-clamp-2 break-keep">
                {favoriteTitle(menuFavorite)}
              </h2>
              <p className="text-caption text-muted truncate">
                {[
                  menuFavorite.type !== "station" && `${favoriteRouteNumber(menuFavorite)}번`,
                  favoriteSubtitle(menuFavorite, favoriteRoute(menuFavorite, routes)),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <FavoriteAction
              icon={Pencil}
              label="이름 바꾸기"
              onClick={() => {
                setFavoriteMenuOpen(false);
                startEdit(menuFavorite);
              }}
            />
            {/* 바로가기는 Safari의 "홈 화면에 추가"로 만드는 웹 전용 기능이라
                휴대폰 앱(Capacitor)에서는 할 수 없어 숨긴다. */}
            {!Capacitor.isNativePlatform() && (
              <FavoriteAction
                icon={Smartphone}
                label="홈 화면에 바로가기 만들기"
                onClick={() => {
                  setFavoriteMenuOpen(false);
                  setShortcutFavorite(menuFavorite);
                  setShortcutOpen(true);
                }}
              />
            )}
            <FavoriteAction
              icon={Trash2}
              label="즐겨찾기에서 지우기"
              danger
              onClick={() => {
                setFavoriteMenuOpen(false);
                removeFavoriteWithUndo(dispatch, state.favorites, menuFavorite);
              }}
            />
            <div className="px-4 pt-2">
              <button
                type="button"
                onClick={() => setFavoriteMenuOpen(false)}
                className="press select-none touch-manipulation w-full h-12 bg-canvas text-ink rounded-full text-body active:bg-line"
              >
                닫기
              </button>
            </div>
          </>
        )}
      </Overlay>

      {/* 로그아웃 확인과 도움말은 설정 서랍(z-50) 안에서 연다. 예전에는 둘 다
          서랍과 같은 z-50이고 서랍보다 먼저 그려져서, 열려도 서랍 뒤에 깔려
          보이지 않았다(4단계 확인 중 발견). 서랍보다 한 층 위(z-[55])에 둔다.
          토스트(z-[60])와 하차 알람(z-[100])보다는 아래다. */}
      {/* 바텀시트: 모서리 28px(hero), sheet 그림자(6장). */}
      <Overlay
        open={logoutConfirmOpen}
        variant="sheet"
        layerClass="z-[55]"
        onDismiss={() => setLogoutConfirmOpen(false)}
        panelClass="bg-surface rounded-t-hero sm:rounded-hero w-full max-w-md p-6 shadow-sheet"
      >
        <h2 className="text-title text-ink mb-2">로그아웃 할까요?</h2>
        <p className="text-body text-muted mb-4">로컬 설정은 유지됩니다.</p>
        <div className="flex gap-2">
          <button
            onClick={() => setLogoutConfirmOpen(false)}
            className="press flex-1 h-12 bg-canvas text-ink rounded-full text-body active:bg-line"
          >
            취소
          </button>
          {/* 예전 빨간 면(흰 글자 3.8:1)은 4-2에서 빨강을 점과 아이콘에만
              쓰기로 해서 brand로 바꿨다. 로컬 데이터는 지워지지 않는 동작이다. */}
          <button
            onClick={performLogout}
            className="flex-1 h-12 bg-brand-fill text-white rounded-full text-body font-semibold press"
          >
            로그아웃
          </button>
        </div>
      </Overlay>

      <Overlay
        open={helpOpen}
        variant="sheet"
        layerClass="z-[55]"
        onDismiss={() => setHelpOpen(false)}
        panelClass="bg-surface rounded-t-hero sm:rounded-hero w-full max-w-md p-4 shadow-sheet"
      >
        <h2 className="text-title text-ink mb-2">도움말</h2>
        <ul className="space-y-2 text-body text-muted">
          {/* 3단계에서 알림이 하단 탭에서 빠져 홈의 종 버튼과 "하차 알림"
              바로가기로 옮겨 갔고, 카드 탭은 숨겨져 있다. 예전 문구("알림 탭",
              "카드 탭")는 없는 탭을 가리켜서 고쳤다(카드 줄은 뺐다).
              그 뒤 홈 빠른 실행("하차 알림" 바로가기)을 지워, 이제 알림 화면은
              종 버튼으로만 들어간다. 없는 버튼을 가리키지 않게 "하차 알림"을
              문구에서 뺐다. */}
          <li>· 홈에서 즐겨찾기를 관리하고 도착 정보를 확인해요.</li>
          <li>· 버스 탭에서 노선을 검색하고 실시간 위치를 볼 수 있어요.</li>
          <li>· 홈의 종 버튼에서 하차 알림을 설정하면 정거장 전에 알려줘요.</li>
          <li>· 큰 글씨·색약 모드는 이 기기에서만 적용돼요.</li>
        </ul>
        <button
          onClick={() => setHelpOpen(false)}
          className="mt-4 w-full h-12 bg-brand-fill text-white rounded-full text-body font-semibold press"
        >
          확인
        </button>
      </Overlay>

      {/* 설정 서랍: canvas 바탕 위에 설정 행을 흰 카드 한 장 + 1px 구분선으로
          묶는다(8장 마이). 예전에는 서랍 전체가 흰 면이고 행마다 아래 선을
          그었다. */}
      <Overlay
        open={menuOpen}
        variant="drawer"
        onDismiss={() => setMenuOpen(false)}
        panelClass="bg-canvas w-72 h-full shadow-sheet overflow-y-auto"
      >
        <div className="pt-[15vh]" />
        <div className="px-4 pb-4 flex items-center justify-between">
          <h2 className="text-title text-ink">설정</h2>
          {/* 아이콘 20px + 안쪽 8px = 36px, ::before로 사방 8px씩 넓혀 52px. */}
          <button
            onClick={() => setMenuOpen(false)}
            aria-label="닫기"
            className="press relative p-2 rounded-full active:bg-line before:content-[''] before:absolute before:-inset-2"
          >
            <X className="w-5 h-5 text-muted" aria-hidden="true" />
          </button>
        </div>
        <div className="mx-4 bg-surface rounded-card border border-line overflow-hidden divide-y divide-line">
        <SettingRow
          icon={Bell}
          label="알림 설정"
          onClick={handleNotification}
          subtitle={notifPermissionLabel}
          subtitleTone={notifPermission === "granted" ? "ok" : "warn"}
        />
        {/* 시간대별 내 정류장(6단계). 끄면 5단계까지와 똑같이 고정 → 첫 번째
            stop_route가 히어로에 올라온다. 출근·퇴근 지정은 아래 "즐겨찾기
            관리"의 정류장+노선 행에서 한다(켠 때만 보인다). 홈은 열릴 때 설정을
            읽으므로, 바꾼 뒤 홈으로 가면 반영된다. */}
        <SettingToggle
          icon={Clock}
          label="시간대별 내 정류장"
          checked={settings.commuteSwitch}
          onChange={(v) => {
            updateSetting("commuteSwitch", v);
            showToast(v ? "시간대별 내 정류장을 켰어요" : "시간대별 내 정류장을 껐어요", "success");
          }}
        />
        {settings.commuteSwitch && (
          <div className="px-4 py-2 bg-canvas/60 space-y-2">
            <CommuteWindowRow
              icon={Sunrise}
              label="출근"
              value={settings.commuteMorning}
              onChange={(w) => updateSetting("commuteMorning", w)}
            />
            <CommuteWindowRow
              icon={Sunset}
              label="퇴근"
              value={settings.commuteEvening}
              onChange={(w) => updateSetting("commuteEvening", w)}
            />
            <p className="text-caption text-muted">
              이 시간에는 출근·퇴근으로 정한 정류장이 홈 맨 위에 올라와요. 정하지 않았거나 시간대
              밖이면 고정한 정류장을 보여 줘요.
            </p>
          </div>
        )}
        {/* 다크 모드(7단계): 끄기 / 켜기 / 기기 설정 따르기. 기본은 끄기다. 앱을 열 때
            main.tsx와 index.html이 같은 저장값을 읽어 첫 화면부터 적용한다. */}
        <ThemeModeRow
          value={settings.themeMode}
          onChange={(mode) => {
            updateSetting("themeMode", mode);
            updateSetting("darkMode", mode === "dark");
            showToast(
              mode === "dark"
                ? "다크 모드를 켰어요"
                : mode === "system"
                  ? "기기 설정에 맞춰요"
                  : "다크 모드를 껐어요",
              "success",
            );
          }}
        />
        {/* 음성 안내: 켜면 하차 알림이 울릴 때 내용을 소리 내어 읽는다
            (lib/voiceGuide, alertMonitorService). 기기가 음성 합성을 지원하지
            않으면 켜지 않고 알린다. 켤 때 한 번 읽어 보는 건 확인용이면서, iOS가
            사용자가 누른 순간에만 소리를 허용해서 이때 한 번 열어 둬야 나중에
            알림이 울릴 때 읽을 수 있기 때문이다. */}
        <SettingToggle
          icon={Volume2}
          label="음성 안내"
          checked={settings.voiceGuide}
          onChange={(v) => {
            if (v) {
              if (!speak("음성 안내를 켰어요. 하차 알림이 울리면 읽어 드려요.")) {
                showToast("이 기기에서는 음성 안내를 쓸 수 없어요", "error");
                return;
              }
            } else {
              stopSpeaking();
            }
            updateSetting("voiceGuide", v);
            showToast(v ? "음성 안내를 켰어요" : "음성 안내를 껐어요", "success");
          }}
        />
        {settings.voiceGuide && (
          <p className="px-4 pb-4 text-caption text-muted">
            하차 알림이 울릴 때 내용을 소리 내어 읽어 줘요. 기기가 무음이면 들리지 않을 수 있어요.
          </p>
        )}
        <SettingRow
          icon={MoreHorizontal}
          label="더보기"
          onClick={() => setMoreOpen((prev) => !prev)}
          expanded={moreOpen}
        />
        {moreOpen && (
          <div className="divide-y divide-line animate-reveal">
            <SettingToggle
              icon={Type}
              label="큰 글씨"
              checked={settings.largeText}
              onChange={(v) => {
                updateSetting("largeText", v);
                showToast(v ? "큰 글씨를 켰어요" : "큰 글씨를 껐어요", "success");
              }}
            />
            <SettingToggle
              icon={Eye}
              label="색약 모드"
              checked={settings.colorBlind}
              onChange={(v) => {
                updateSetting("colorBlind", v);
                showToast(v ? "색약 모드를 켰어요" : "색약 모드를 껐어요", "success");
              }}
            />
            <SettingRow
              icon={HelpCircle}
              label="도움말"
              onClick={() => setHelpOpen(true)}
            />
          </div>
        )}
        {hasSession && (
          <SettingRow
            icon={LogOut}
            label="로그아웃"
            danger
            onClick={() => setLogoutConfirmOpen(true)}
          />
        )}
        </div>
      </Overlay>
    </div>
  );
}

/**
 * 설정 서랍의 화면 모드 선택(7단계). 세 알약을 같은 폭으로 나란히 둔다. 선택은 색뿐 아니라
 * 체크 아이콘으로도 보이고, 화면 읽기 프로그램에는 라디오 묶음으로 읽힌다.
 * "켜기"일 때만 안내 한 줄: iOS 홈 화면 앱의 상태바 글자색은 앱이 정할 수 없고 기기 모드를
 * 따라서, 기기가 라이트인데 앱만 다크이면 맨 위 시계 글자가 안 보일 수 있다(12장 "7단계").
 */
function ThemeModeRow({ value, onChange }: { value: ThemeMode; onChange: (mode: ThemeMode) => void }) {
  const options: { mode: ThemeMode; label: string }[] = [
    { mode: "light", label: "끄기" },
    { mode: "dark", label: "켜기" },
    { mode: "system", label: "기기 설정" },
  ];
  return (
    <div className="px-4 py-2">
      <span id="theme-mode-label" className="flex items-center gap-4 text-body text-ink">
        <Moon className="w-4.5 h-4.5 shrink-0 text-muted" aria-hidden="true" />
        다크 모드
      </span>
      {/* Astryx SegmentedControl. 칸 폭은 글자만큼이고(같은 폭으로 나누면 "기기 설정"이 잘린다) 선택 칸이 미끄러지듯 옮겨 간다. 방향키 이동과
          "선택됨" 읽기는 컴포넌트가 맡는다. 예전 알약 모양의 체크 아이콘은 선택 칸 배경 차이로 대신한다. */}
      <div className="mt-2">
        <SegmentedControl
          label="다크 모드"
          value={value}
          layout="hug"
          onChange={(v) => onChange(sanitizeThemeMode(v))}
        >
          {options.map(({ mode, label }) => (
            <SegmentedControlItem
              key={mode}
              value={mode}
              label={label}
              /* 기본 높이가 약 24px이라 누르기 어려웠다. */
              className="min-h-11"
            />
          ))}
        </SegmentedControl>
      </div>
      {value === "dark" && (
        <p className="mt-2 text-caption text-muted">
          기기가 라이트 모드이면 홈 화면 앱 맨 위 시계 글자가 잘 안 보일 수 있어요. 그럴 때는 "기기 설정"을 고르세요.
        </p>
      )}
      {value === "system" && (
        <p className="mt-2 text-caption text-muted">기기의 화면 모드를 그대로 따라요.</p>
      )}
    </div>
  );
}

/**
 * "즐겨찾기 관리"의 한 줄.
 *
 * 왼쪽은 홈과 같은 노선 번호 배지·정류장 핀이다. 예전에는 줄마다 똑같은 별이라 노선과
 * 정류장을 가릴 수 없었다. 글자 자리 전체가 이름 바꾸기 버튼이고, 나머지 동작은 "더보기"
 * 하나로 모았다. 예전에는 버튼 셋이 늘어서서 이름 자리가 100px 남짓이었고, 안내 문구와
 * 달리 줄을 눌러도 아무 일이 없었다.
 */
function FavoriteRow({
  fav,
  route,
  editing,
  editName,
  onEditName,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onMore,
  commuteOn,
  onToggleCommute,
}: {
  fav: Favorite;
  route: Route | undefined;
  editing: boolean;
  editName: string;
  onEditName: (name: string) => void;
  onStartEdit: () => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onMore: () => void;
  commuteOn: boolean;
  onToggleCommute: (slot: CommuteSlot) => void;
}) {
  const title = favoriteTitle(fav, route?.number);
  const badge =
    fav.type === "station" ? (
      <StationBadge />
    ) : (
      <RouteBadge
        number={route?.number || favoriteRouteNumber(fav)}
        isMain={route ? isMainRoute(route.name) : true}
      />
    );

  if (editing) {
    return (
      /* form으로 감싸면 휴대폰 키보드의 확인키가 그대로 저장이 된다. 배지는 남겨 어느
         즐겨찾기를 고치는지 보이게 하고, 버튼은 아랫줄로 내려 입력칸을 넓힌다. */
      <form
        className="px-4 py-2"
        onSubmit={(e) => {
          e.preventDefault();
          onSaveEdit();
        }}
      >
        <div className="flex items-center gap-4">
          {badge}
          {/* min-w-0이 없으면 입력칸 기본 너비 때문에 줄이 카드 밖으로 삐져나간다. */}
          <input
            value={editName}
            onChange={(e) => onEditName(e.target.value)}
            onFocus={(e) => e.target.select()}
            autoFocus
            aria-label="즐겨찾기 이름"
            placeholder={favoriteTitle({ ...fav, nickname: undefined }, route?.number)}
            enterKeyHint="done"
            className="min-w-0 flex-1 h-11 px-4 bg-canvas rounded-tile text-base text-ink placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-brand"
          />
        </div>
        <div className="mt-2 flex items-center justify-end gap-2">
          <p className="flex-1 min-w-0 text-caption text-muted break-keep">
            비우면 원래 이름으로 돌아가요
          </p>
          <button
            type="button"
            onClick={onCancelEdit}
            className="press select-none touch-manipulation shrink-0 h-11 px-4 rounded-full text-body text-ink active:bg-canvas"
          >
            취소
          </button>
          <button
            type="submit"
            className="press select-none touch-manipulation shrink-0 h-11 px-4 rounded-full bg-brand-fill text-white text-body font-semibold active:bg-brand-fill-deep"
          >
            저장
          </button>
        </div>
      </form>
    );
  }

  return (
    <div>
      <div className="flex items-center pr-2">
        <button
          type="button"
          onClick={onStartEdit}
          className="flex-1 min-w-0 min-h-16 pl-4 pr-2 py-2 flex items-center gap-4 text-left select-none touch-manipulation press-row active:bg-canvas"
        >
          {badge}
          <span className="flex-1 min-w-0">
            <span className="block text-body-strong leading-snug text-ink line-clamp-2 break-keep [overflow-wrap:anywhere]">
              {title}
            </span>
            {/* 노선 목록이 늦게 와도 줄 높이는 그대로 둔다. */}
            <span className="block h-4.5 text-caption text-muted truncate">
              {favoriteSubtitle(fav, route)}
            </span>
          </span>
          <span className="sr-only">이름 바꾸기</span>
        </button>
        <button
          type="button"
          onClick={onMore}
          aria-label={`${title} 더보기`}
          className="press shrink-0 w-11 h-11 rounded-full flex items-center justify-center text-muted select-none touch-manipulation active:bg-canvas"
        >
          <MoreHorizontal className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>
      {/* 출근·퇴근 지정(6단계). 시간대 기능을 켠 때, 남은 분이 있는 정류장+노선에만
          보인다. 한 시간대에는 하나만 지정된다. 이름과 같은 자리(배지 56 + 틈 16)에서 시작한다. */}
      {commuteOn && fav.type === "stop_route" && (
        <div className="pl-[5.5rem] pr-4 pb-4 flex flex-wrap items-center gap-2">
          {(["morning", "evening"] as const).map((slot) => (
            <CommutePill
              key={slot}
              slot={slot}
              selected={fav.commute === slot}
              onToggle={() => onToggleCommute(slot)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** "더보기" 시트의 한 줄. */
function FavoriteAction({
  icon: Icon,
  label,
  danger,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full min-h-14 px-4 flex items-center gap-4 text-left text-body text-ink select-none touch-manipulation press-row active:bg-canvas"
    >
      <Icon className={`w-5 h-5 shrink-0 ${danger ? "text-danger" : "text-muted"}`} />
      {label}
    </button>
  );
}

/** 즐겨찾기 행의 출근/퇴근 알약. 선택은 색뿐 아니라 체크 아이콘으로도 보인다. */
function CommutePill({
  slot,
  selected,
  onToggle,
}: {
  slot: "morning" | "evening";
  selected: boolean;
  onToggle: () => void;
}) {
  const label = slot === "morning" ? "출근" : "퇴근";
  const Icon = selected ? Check : slot === "morning" ? Sunrise : Sunset;
  /* 보이는 높이 28px, ::before로 위아래 8px씩 넓혀 누르는 영역 44px. 좌우는
     넓히지 않아 옆 알약과 겹치지 않는다. */
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={selected}
      aria-label={`${label} 정류장으로 정하기`}
      className={`relative h-7 px-2 shrink-0 whitespace-nowrap rounded-full border flex items-center gap-2 text-caption font-semibold select-none touch-manipulation press before:content-[''] before:absolute before:inset-x-0 before:-inset-y-2 ${
        selected
          ? "bg-brand-soft border-brand text-brand"
          : "bg-surface border-line text-muted active:bg-canvas"
      }`}
    >
      <Icon className="w-3 h-3" aria-hidden="true" />
      {label}
    </button>
  );
}

/** 설정 서랍의 시간대 한 칸. "출근" 아래에 "05시 ~ 11시". 선택 상자 글자 크기 16px은 iOS가 선택 상자를 확대하지 않는 최소값이다. */
function CommuteWindowRow({
  icon: Icon,
  label,
  value,
  onChange,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: { start: number; end: number };
  onChange: (w: { start: number; end: number }) => void;
}) {
  const selectClass =
    "h-11 min-w-0 flex-1 rounded-tile bg-surface border border-line px-2 text-base text-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-brand";
  const hours = Array.from({ length: 24 }, (_, h) => h);
  /* 서랍 폭(288px)에서 한 줄에 다 넣으면 큰 글씨에서 꺾인다. 이름 줄 아래에 두 선택 상자를
     같은 폭으로 나란히 둔다. */
  return (
    <div>
      <span className="flex items-center gap-2 mb-2 text-body text-ink">
        <Icon className="w-4 h-4 text-muted" aria-hidden="true" />
        {label}
      </span>
      <div className="flex items-center gap-2">
        <select
          aria-label={`${label} 시작 시각`}
          value={value.start}
          onChange={(e) => onChange({ ...value, start: Number(e.target.value) })}
          className={selectClass}
        >
          {hours.map((h) => (
            <option key={h} value={h}>
              {String(h).padStart(2, "0")}시
            </option>
          ))}
        </select>
        <span className="text-muted shrink-0" aria-hidden="true">
          ~
        </span>
        <select
          aria-label={`${label} 끝 시각`}
          value={value.end}
          onChange={(e) => onChange({ ...value, end: Number(e.target.value) })}
          className={selectClass}
        >
          {hours.map((h) => (
            <option key={h} value={h}>
              {String(h).padStart(2, "0")}시
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function SettingRow({
  icon: Icon,
  label,
  onClick,
  danger,
  expanded,
  subtitle,
  subtitleTone,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  onClick: () => void;
  danger?: boolean;
  expanded?: boolean;
  subtitle?: string;
  subtitleTone?: "ok" | "warn";
}) {
  return (
    /* 행 사이 선은 감싸는 카드의 divide-y가 긋는다. 예전에는 행마다 아래 선을
       긋고 마지막 행만 빼느라 last 값을 따로 넘겼다. 행 높이는 6장 목록 행 최소
       64px. 글자는 Body ink(예전 muted는 흰 면 위 4.0:1). 빨강은 점과 아이콘에만
       쓰므로(4-2) 로그아웃은 아이콘만 danger다. */
    <button
      onClick={onClick}
      className="w-full min-h-16 flex items-center gap-4 px-4 py-2 select-none touch-manipulation active:bg-canvas press-row"
    >
      <Icon className={`w-4.5 h-4.5 shrink-0 ${danger ? "text-danger" : "text-muted"}`} />
      <span className="flex-1 text-left text-body text-ink">
        {label}
      </span>
      {subtitle && (
        <span
          className={`text-caption font-semibold ${
            subtitleTone === "ok" ? "text-live" : "text-delay"
          }`}
        >
          {subtitle}
        </span>
      )}
      <ChevronRight
        className={`w-4 h-4 text-faint transition-transform duration-normal ${
          expanded ? "rotate-90" : ""
        }`}
        aria-hidden="true"
      />
    </button>
  );
}

function SettingToggle({
  icon: Icon,
  label,
  checked,
  onChange,
  disabled,
  note,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  /** 아직 동작하지 않는 기능을 조작 가능한 것처럼 보이지 않게 잠글 때 */
  disabled?: boolean;
  /** "준비 중"처럼 상태를 알려주는 짧은 문구 */
  note?: string;
}) {
  return (
    /* SettingRow와 같은 행(최소 64px, 선은 카드의 divide-y). 잠긴 행은
       아이콘과 이름을 faint(비활성)로 내리고, "준비 중" 같은 상태 문구는
       정보라 muted로 둔다. */
    <div className="w-full min-h-16 flex items-center gap-4 px-4 py-2">
      <Icon className={`w-4.5 h-4.5 shrink-0 ${disabled ? "text-faint" : "text-muted"}`} />
      <span
        className={`flex-1 text-left text-body ${
          disabled ? "text-faint" : "text-ink"
        }`}
      >
        {label}
      </span>
      {note && <span className="text-caption text-muted">{note}</span>}
      <div className={disabled ? "opacity-40 pointer-events-none" : undefined}>
        <Toggle checked={checked} onChange={onChange} label={label} />
      </div>
    </div>
  );
}