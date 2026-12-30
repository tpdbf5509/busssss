# CLAUDE.md — BUS STOP (busssss)

새 세션을 시작하면 이 파일을 먼저 읽습니다.
UI를 만들거나 고치는 작업이면 `DESIGN.md`도 반드시 읽습니다. 디자인 값과 단계별 계획은 그 문서가 기준입니다.

---

## 1. 프로젝트

- 전주시 버스 앱입니다. 실시간 도착 정보, 노선과 정류장 검색, 즐겨찾기, 하차 알림을 제공합니다.
- 핵심 목표: **앱을 열자마자 내 정류장에서 내 버스가 몇 분, 몇 정거장 남았는지 보이는 것.**
- 스택: Vite + React 19 + TypeScript + Tailwind CSS 3 + lucide-react + Pretendard + Astryx(일부 컴포넌트, 아래 5-2장)
- 백엔드: Supabase (DB 캐시 + Edge Function 프록시)
- 배포: Vercel (`busssss-rouge.vercel.app`), iPhone 홈 화면 앱(PWA)으로도 씁니다.

## 2. 명령어

| 명령 | 용도 |
|---|---|
| `npm run dev` | 개발 서버 |
| `npm run typecheck` | 타입 검사 |
| `npm run lint` | ESLint |
| `npm run test` | Vitest (`src/lib`, `src/services`, `src/store`의 `*.test.ts`) |
| `npm run build` | 배포 빌드 |
| `npm run ios:sync` | 웹 빌드를 아이폰 앱 프로젝트(`ios/`)에 넣기. Node 24 이상 필요 |
| `npm run ios:open` | Xcode로 열기 (Mac 필요) |

작업을 끝냈다고 말하기 전에 `typecheck`, `lint`, `test`, `build`를 모두 실행하고 결과를 확인합니다.

## 3. 폴더

```
src/
  App.tsx              탭 전환, 딥링크(?favorite=), 하차 알람 모달
  screens/             Home, Bus(정류장·노선 상세 포함), Route(길찾기), Alert(홈 헤더 벨로 들어감), My, Card(숨김), Auth(미사용)
  components/          HeroArrivalCard·MiniRouteLine(홈 히어로), BottomNav(떠 있는 4탭), Toast,
                       ScreenStack(화면 전환), LongList(보이는 줄만 그리는 긴 목록), Overlay(서랍·시트·팝업), AppHeader(접히는 헤더),
                       ui.tsx(공통: 스켈레톤, 빈 상태, 신뢰도 칩, 토글, 뒤로 가기), RegionModal(미사용)
  hooks/               useArrivalInfo(홈, 20초 폴링), useAutoRefresh(정류장 화면·길찾기, 20초), useBusLocations(15초), useDropoffAlertMonitor, useTodayTimetable(오늘 배차시간표, 폴링 없음)
  services/            arrivalService(캐시·검증), routeService, directRouteService(길찾기 직행 경로), stationService, alertMonitorService(하차 알림 20초 감시·기록), timetableService(ITS 시간표 노선당 하루 한 번 저장)
  api/                 tago.ts, jeonju.ts, jeonjuBis.ts → 모두 Supabase 프록시 경유
  lib/                 formatArrival, reliability, stopPosition, arrivalMatch(버스와 도착 시간 맞추기), arrivalPlausibility, heroArrival(히어로 상태·히어로 고르기), commute(출근·퇴근 시간대), serviceSchedule·heroSchedule(운행 전·종료·다음 출발 문구), appSettings(큰 글씨·색약·시간대), dropoffAlert(하차 알림 판정·탄 차량 고정) 등 순수 로직
  store/               AppProvider + appContext(useApp) + appReducer(즐겨찾기 고정 포함) + localStorage 저장
scripts/contrast-check.mjs   DESIGN.md 4장 색 대비 계산, 값은 src/index.css의 색 변수에서 읽음 (node scripts/contrast-check.mjs --md)
ios/                   아이폰 앱 프로젝트(Capacitor). 화면 파일(App/App/public)은 ios:sync가 넣고 저장소에는 올리지 않음
capacitor.config.ts    앱 이름·앱 ID·웹 빌드 폴더
.github/workflows/ios.yml  아이폰 앱이 빌드되고 시뮬레이터에서 켜지는지 확인
supabase/functions/    tago-proxy, jeonju-proxy, bis-proxy, sync-bus-data, sync-station-coords(정류장 좌표 → bus_station_coords)
public/                manifest.json, sw.js, icons/
```

## 4. 데이터와 API — 꼭 알아야 할 제약

- **모든 외부 API는 Supabase Edge Function 프록시로 부릅니다.** 브라우저에서 공공 API를 직접 부르지 않습니다(CORS).
  - `tago-proxy`: TAGO 도착 정보, 버스 위치
  - `jeonju-proxy`: 전주시 노선 API
  - `bis-proxy`: 전주 ITS. `?routeId=`는 배차시간표, `?nodeId=`는 정류장 도착 예정(차량번호 포함), `?positionRouteId=`는 노선의 버스 위치
  - `sync-bus-data`: 정적 노선 데이터를 DB에 채우는 함수
  - `sync-station-coords`: 정류장 좌표(`bus_station_coords`)를 TAGO에서 받아 채우는 함수. `?dryRun=1`이면 읽기만 합니다
- 환경 변수: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
- **정적 데이터와 실시간 데이터를 나눕니다.**
  - 노선 목록, 기점·종점, 정류장 순서 → Supabase DB(`bus_routes_cache`, `bus_route_stops_cache`)
  - 버스 위치, 도착 시간 → API 실시간 호출
- **TAGO 규칙**: 전주 cityCode `35010`, 노선·정류장 ID는 `JUB` 접두사
- **요청 제한(403/429)**: 한꺼번에 많이 부르지 않습니다. 순서대로, 간격을 두고 부릅니다(`sync-bus-data`는 350ms 간격 + 백오프). 새 화면에서 API 호출을 늘리기 전에 기존 캐시와 훅을 먼저 씁니다.
- **버스 위치는 ITS를 먼저 쓰고, 실패할 때만 `jeonju-proxy`를 부릅니다**(`fetchBusLocations`). `jeonju-proxy`의 버스 위치 API는 하루 약 1,000번이 한도이고 모든 사용자가 나눠 씁니다. 다 쓰면 자정까지 모든 노선이 끊깁니다(2026-12-27 제보, 약 1,000번 성공한 뒤 전부 거부). 화면 확인도 운영 서버를 부르면 이 한도를 쓰므로 가짜 응답으로 합니다. ITS 순번은 `CURRENT_NODE_ORD`가 `sequence_no`와 같고 `LATEST_STOP_ORD`는 다릅니다.
- **서버 오류 응답의 원문을 화면에 쓰지 않습니다.** 내용은 콘솔에만 남기고 화면에는 정해 둔 문구를 씁니다.
- **노선 목록과 노선별 정류장 목록은 폰에 하루 저장합니다**(`lib/staticCache.ts`, `routeService`). 앱을 열 때마다 노선 454개(약 260KB)를 받은 뒤에야 홈이 도착 조회를 시작했고, 데이터 서버(Supabase DB)는 싱가포르에 있어 한국에서 왕복이 깁니다. DB의 노선 데이터가 바뀌면 최대 하루 늦게 반영됩니다. 실시간 값(도착·위치)은 저장하지 않습니다. `index.html`의 `preconnect`는 빌드할 때 `VITE_SUPABASE_URL`로 채워집니다.
- **캐시**: 도착 정보 15초 캐시, 같은 정류장의 여러 노선은 한 번만 호출(`arrivalService`)
- **버스 위치는 정류장 단위입니다.** 전주 실시간 API는 GPS 좌표가 아니라 "가장 가까운 정류장 순번"만 줍니다. 지도 위 정확한 위치나 정류장 사이 연속 이동은 표시할 수 없습니다.
- **도착 시간은 GPS로 본 그 버스의 것만 씁니다**(`lib/arrivalMatch.ts`의 `resolveArrival`, 홈·정류장·길찾기 공통). TAGO 도착 목록은 3~5분 동안 같은 값에 멈춰 있어(실측 2026-12-25, 정류장 8곳) 그대로 쓰면 실제보다 늦고, 지나간 버스의 시간이 다음 버스에 붙습니다("32정거장 전인데 1분"). 순서: ① ITS 도착 목록(30초 안쪽으로 바뀜, 대략 9정거장 안의 버스만)에서 차량번호가 같은 버스 ② TAGO 시간을 GPS 정거장 수에 맞춰 줄인 값 ③ 시간 없이 정거장 수만. TAGO 값을 그대로 화면에 쓰지 않습니다.
- **TAGO를 기다리는 것은 필요할 때만입니다**(`arrivalMatch.tagoNeeded`, `arrivalService`). TAGO 도착은 보통 0.1초인데 4건 중 1건이 2초, 10건 중 1건이 5초 넘게 걸립니다(서버 기록 2026-12-28, 24시간 약 2,000건). 세 조회를 다 기다리던 때는 가장 느린 TAGO가 화면 속도를 정했습니다. 이제 ITS와 GPS만으로 답이 정해지면 TAGO를 기다리지 않고, TAGO가 꼭 필요한데 GPS로 버스를 찾았으면 1.5초만 기다려 정거장 수를 먼저 보여 준 뒤 TAGO가 오면 시간을 채웁니다(`onRefine`). GPS로 버스를 못 찾았을 때는 TAGO가 유일한 단서라 끝까지 기다립니다. `tagoNeeded`는 `resolveArrival`의 분기와 같은 순서라 한쪽을 고치면 다른 쪽도 고칩니다(시험이 둘의 일치를 확인).
- **도착 분은 내림입니다**(`arrivalMinutesFromSeconds`). 반올림으로 바꾸지 않습니다. 늦게 말하면 버스를 놓치기 때문입니다.
- **`fetchArrivalInfo`가 `null`이면 "확인해 보니 오는 버스가 없음"이고, 연결 실패는 `ArrivalUnavailableError`를 던집니다.** 두 가지를 섞지 않습니다(화면 상태 `empty` / `error`, 길찾기는 `"failed"`). 새로고침 결과는 `triggerArrivalRefresh()`가 돌려주는 성공·실패 수로 알립니다.
- **노선은 번호가 아니라 ID나 `Route`로 넘깁니다.** 같은 번호가 방향·분선별로 여러 개라 번호로 다시 찾으면 다른 노선이 나옵니다. 정류장 화면은 `StationRoute.route`를 그대로 씁니다.
- `ArrivalInfo.minutes === null`은 "시간을 믿을 수 없음"입니다. 이때도 `stopsAway`는 GPS 확인 값이라 그대로 보여 줍니다.
- `ArrivalInfo.atOrigin`은 가장 가까운 버스가 노선 첫 정류장(기점)에 서 있다는 뜻입니다. 버스 위치를 정류장 ID나 이름으로 확인한 경우만 켜집니다(순번 어림잡기로는 켜지 않음). 기점에 선 버스는 TAGO 도착 목록에 없어 시간이 비므로, 홈은 "출발 전"으로 보여 줍니다(DESIGN.md 7-3).
- **도착 시간을 보여 주는 화면은 모두 20초마다 갱신하고, 30초 넘은 값은 지웁니다**(`lib/arrivalFreshness.ts`). 정류장 화면과 길찾기는 예전에 한 번만 받아서 버스가 코앞인데 15분으로 남았습니다(2026-12-26 제보). 화면이 숨겨지면 멈추고, 다시 열면 옛 값 대신 불러오는 중을 보여 줍니다. 정류장 화면은 "실시간 도착" 탭을 보는 동안만 갱신합니다.
- 갱신에 실패하면 예전 값을 남기지 않습니다. 오래된 값을 보여 주는 것보다 "정보 없음"이 낫습니다.
- 서비스워커(`public/sw.js`)는 API 응답을 캐시하지 않습니다. 화면 자산이 크게 바뀌면 `CACHE_NAME` 버전을 올립니다.

## 5. 상태 저장

- 사용자 데이터는 모두 localStorage에만 있습니다. 서버에 올라가는 사용자 데이터는 없습니다.
  - `busssss_favorites_v1`, `busssss_alerts_v1`, `busssss_recent_routes_v1`, `busssss_alert_records_v1`(알림 센터), `busssss_settings_v1`(큰 글씨·색약·시간대별 내 정류장·화면 모드·음성 안내), `busssss_bis_times_v1`(오늘 날짜의 ITS 배차시간표, 노선별, 날짜가 다르면 버림)
  - 사용자 데이터가 아닌 정적 데이터 저장: `busssss_routes_v1`(노선 목록, 하루), `busssss_route_stops_v1`(노선별 정류장 목록, 하루, 최대 12노선)
  - 하차 알림 감시용: `busssss_alert_fired_v1`(이미 울린 알림, 중복 방지), `busssss_alert_vehicle_seen_v1`(고정한 차량을 마지막으로 본 시각)
- 저장 형식을 바꿀 때는 예전 데이터가 그대로 읽히게 합니다. 새 필드는 선택 필드(`?`)로 추가합니다.
- 즐겨찾기 이름: 사용자가 붙인 이름은 `Favorite.nickname?`(선택 필드), `label`은 노선·정류장 번호입니다. 예전에는 이름이 `label`을 덮어써서, 읽을 때 `normalizeFavorite`가 옮깁니다. 화면에 쓸 이름과 둘째 줄은 `lib/favoriteDisplay.ts`만 씁니다. 손대지 않은 옛 예시 즐겨찾기는 읽을 때 뺍니다(`lib/exampleFavorites.ts`). 처음 여는 앱은 빈 목록입니다.
- 즐겨찾기를 지울 때는 `store/removeFavorite.ts`를 써서 "되돌리기"를 함께 띄웁니다.
- 즐겨찾기 종류: `station`(정류장), `route`(노선), `stop_route`(정류장+노선, 도착 시간이 있는 유일한 종류)
- 하차 알림 탄 차량 고정(`AlertSetting`, 선택 필드): `vehicleNo?`·`boundAt?`가 있으면 그 차량만 보고 울립니다. 고정은 이번 탑승 한 번이라, 울린 뒤·30분 안 보일 때·3시간 뒤에 풀리고 `awaitingVehicle?: true`(다시 고르기 대기, 울리지 않음)가 됩니다. 셋 다 없으면 예전처럼 모든 차량 기준이고 예전 저장값과 같은 모양입니다. 규칙은 `lib/dropoffAlert.ts`, 근거는 `DESIGN.md` 12장 "하차 알림 차량 고정".
- 화면 모드(7단계): `AppSettings.themeMode: "light" | "dark" | "system"`(선택 필드, 기본 `"light"`). `darkMode`는 `themeMode === "dark"`의 거울이다. 예전 저장값은 `themeMode`가 없으면 끄기로 읽고 옛 `darkMode: true`는 읽지 않는다(`parseSettings`). `index.html`의 작은 스크립트와 `main.tsx`가 첫 화면 전에 `html.dark`를 붙인다(`applyAppearance`). 저장 키·값을 바꾸면 `index.html` 스크립트도 함께 고친다.
- 시간대별 내 정류장(6단계): `Favorite.commute?: "morning" | "evening"`(선택 필드, `stop_route`만, 한 시간대에 하나, reducer `SET_FAVORITE_COMMUTE`). 설정 `commuteSwitch`(기본 꺼짐)·`commuteMorning`(기본 5~11시)·`commuteEvening`(기본 15~21시)은 `appSettings`가 읽고 이상한 값은 기본값으로 바로잡는다. 켜고 지금이 그 시간대면 지정한 것이 먼저, 아니면 고정 → 첫 번째(`pickHeroFavoriteForSlot`). 끄면 5단계까지와 같다.
- 즐겨찾기 고정: `pinned?: boolean`(선택 필드). `stop_route` 하나만 고정되고(reducer `SET_FAVORITE_PIN`), 고정한 것이 홈 히어로에 올라갑니다. 없으면 첫 번째 `stop_route`입니다. 고정하지 않은 항목에는 `pinned` 키를 두지 않아 예전 저장 형식과 같습니다.

## 5-1. 화면 구성 (디자인 개선 0~5단계 뒤)

- 하단 탭은 4개입니다: 홈, 버스, 길찾기, 마이. 화면 위에 떠 있는 카드 모양이고 아이콘만 보입니다(라벨은 `sr-only`). 선택된 탭은 연한 파란 알약입니다(`BottomNav`, `pb-nav-safe`, 스크롤 영역 `pb-nav-clear`).
- 알림 화면은 탭이 아닙니다. 홈 헤더의 종 버튼(안 읽은 알림이 있으면 빨간 점)으로만 들어가고, 위쪽 뒤로 가기로 돌아갑니다. 하차 알림 설정도 이 화면에서만 합니다. (예전 홈 빠른 실행 "하차 알림"은 지웠습니다.) 하차 알림 추가는 노선 → 하차 정류장 → 탄 버스 → 알림 설정 순서입니다. 탄 버스 목록은 버스 위치 조회를 한 번만 쓰고, 보이는 버스가 없으면 건너뜁니다. 알림 카드에는 기준 줄("5668번 차량 기준 · 바꾸기" 또는 "모든 버스 기준 · 버스 고르기")이나, 고정이 풀린 뒤 다시 고르기 안내가 보입니다. 다시 고르기 안내는 홈에 띄우지 않습니다(사용자 결정, 알림 센터 기록과 종 버튼 빨간 점으로 충분).
- 홈: 얇은 헤더 → 히어로(내 정류장 + 내 버스, 7가지 상태) → 다른 즐겨찾기 → 점선 추가 행 → 최근 본 노선 (`DESIGN.md` 7장). 빠른 실행 4칸은 지웠습니다(`DESIGN.md` 7-7, 12장). 같은 길이 하단 탭과 헤더 버튼에 있습니다.
- 히어로 "기점 대기" 상태: 시간이 없고 가장 가까운 버스가 기점에 서 있으면 "출발 전"(`ArrivalInfo.atOrigin`, 4장).
- 히어로 시간표 문구(6단계): 정보 없음·기점 대기일 때만, 노선 목록의 첫차·막차(`serviceStatus`)로 "운행 전 / 운행 종료 · 내일 첫차"를, 운행 중이면 ITS 시간표(`fetchBisTimeInfo`)로 "다음 출발"을 보여 준다(`heroScheduleNote`, DESIGN.md 7-3). **ITS와 첫차·막차는 모두 기점 출발 시각이라 내 정류장 도착처럼 쓰지 않는다**(문구에 기점 이름과 "출발"을 밝힌다). ITS는 히어로 노선당 하루 한 번만 받고(`timetableService`) 20초 갱신에 넣지 않는다. 다른 즐겨찾기 행은 시간표를 부르지 않고 첫차·막차만 쓴다(`rowScheduleLabel`).
- 알림(토스트)은 얇은 헤더 바로 아래(`top-safe-16`)에 뜹니다. 3초 동안 히어로 첫 줄을 덮습니다(사용자 결정).
- 다크 모드: 마이 → 메뉴(≡) → "다크 모드" 끄기 / 켜기 / 기기 설정(기본 끄기). 색은 CSS 변수(`src/index.css`의 `:root`, `html.dark`)이고 값은 `DESIGN.md` 4-7. 상태바·주소창 색(`theme-color`)은 앱 설정에 맞춰 바뀌지만 iOS 홈 화면 앱은 홈 화면에 추가할 때 읽는다(8장).
- 시간대별 내 정류장: 마이 → 메뉴(≡)에서 켜고 끄고 시간대를 고친다. 출근·퇴근 지정은 마이 → 즐겨찾기 관리의 알약(켠 때만 보임).
- 마이 즐겨찾기 관리: 줄을 누르면 이름 바꾸기, "더보기(…)"에 이름 바꾸기·홈 화면 바로가기(웹만)·지우기가 있습니다.
- 정류장 검색의 "다음 ○○": `useNextStopNames` → `services/nextStopService.ts`. 검색 결과에만 붙이고(요청 2번, 저장함) 전체 목록에는 쓰지 않습니다.
- 음성 안내: 마이 → 메뉴(≡) → "음성 안내"(기본 꺼짐). 켜면 하차 알림이 울릴 때 `lib/voiceGuide.ts`가 내용을 음성 합성(speechSynthesis, ko-KR)으로 읽고, 알람을 끄면 읽던 것도 멈춥니다. 알림의 소리 설정과는 따로입니다. 켜는 순간 한 번 읽어 보는데, iOS가 사용자가 누른 순간에만 소리를 허용하기 때문입니다. 음성 합성이 없는 기기에서는 켜지지 않고 토스트로 알립니다. 홈·도착 정보를 읽어 주지는 않습니다.
- 큰 글씨·색약 모드: 마이 → 메뉴(≡) → 더보기. 설정(`lib/appSettings.ts`)은 앱을 열 때 `main.tsx`가 `html`에 붙이고, 마이에서 바꾸면 다시 붙입니다.
- 길찾기(8단계): 출발·도착 정류장 두 칸에서 고릅니다. 검색 목록은 정류장 번호별로 따로 보여 주고(같은 이름이어도 번호가 다르면 다른 줄, 칸에는 "이름 (번호)", 둘째 줄에 "다음 ○○"), 즐겨찾기 알약은 이름만 알아서 같은 이름 정류장을 길 양쪽까지 한 묶음으로 씁니다. 인기 목적지는 부르는 이름과 정류장 이름이 달라 `lib/popularDestinations.ts`에 실제 정류장 이름을 적어 둡니다. 현재 위치 출발은 칸에 "근처 정류장"으로 보이고, 도착을 고르기 전에는 지도(`components/NearbyMap.tsx`, Leaflet + OpenStreetMap 타일, 지도를 처음 쓸 때 지연 불러오기)에 내 위치와 근처 정류장 번호표를 찍고 아래 목록이 같은 번호로 이름·번호·직선거리를 말합니다. 갈아타지 않고 갈 수 있는 노선을 정거장 수 순으로 보여 줍니다. 결과는 모두 접힌 채 시작하고, 줄마다 방면·정거장 수·도착 시간(위 3개)이 보입니다. 누르면 단계(승차 정류장·탑승·정거장 수·하차)가 펼쳐집니다. 규칙은 `lib/directRoutes.ts`(순수 함수, 시험 있음), 조회는 `services/directRouteService.ts`입니다. 검색 한 번의 요청: 노선-정류장 조회 1회(`in`으로 묶음) + 정류장 목록 최대 6회(5분 저장) + 도착 정보 최대 3회(순서대로, 결과를 보는 동안 20초마다 다시). 정거장 수는 노선 상세와 같은 정류장 목록 위치로 세고(순번 차이 아님), 목록에서 못 찾으면 그 줄을 뺍니다. **걷는 시간, 버스 이동 시간은 보여 주지 않습니다**(걷는 길·소요시간 데이터가 없어 지어낼 수 없음). 현재 위치 출발은 누른 순간의 위치를 한 번만 받아(`lib/geolocation.ts`) 좌표 표 `bus_station_coords`에서 500m 안 정류장을 찾고(`services/nearbyStationService.ts`, `lib/geo.ts`), 승차 정류장까지 **직선거리**만 보여 줍니다. 좌표 표는 `supabase/functions/sync-station-coords`(TAGO 정류소 목록)가 채우며, 표가 비어 있으면 "가까운 정류장을 찾지 못했어요"가 나옵니다. 직행이 없으면 "직행 버스가 없어요"라고 말하고 가짜 경로를 만들지 않습니다.
- 화면 그리기 예외: 앱 전체와 길찾기 지도는 `ErrorBoundary`(`components/ErrorBoundary.tsx`)로 감쌉니다. 없으면 예외 하나로 앱이 통째로 지워져 하얀 화면만 남습니다(홈 화면 앱 길찾기 위치 허용 직후 실제로 겪음). 앱 전체 화면은 예외 내용을 글자로 보여 줘서 폰 캡처로 원인을 알 수 있습니다. 지도에서 예외가 나면 지도 자리만 안내 글로 바뀌고 목록은 남습니다.
- 화면이 바뀌면 `ScreenStack`이 예전 화면을 300ms 동안 함께 그립니다. 층마다 자기 스크롤 상자라 새 화면은 맨 위에서 시작합니다. 버스 탭 안(검색 → 정류장 ↔ 노선)도 같은 부품을 한 번 더 씁니다. 노선 상세에서 정류장을, 정류장에서 노선을 이어서 열 수 있고 뒤로 가기는 온 순서대로 돌아갑니다(`BusScreen`의 `opened`). 보고 있는 탭을 다시 누르면 맨 위로 올라갑니다.
- 탭 화면(홈·버스·길찾기·마이) 머리글의 검은 제목은 같은 높이입니다. 홈은 "전주시 ▾" 아래, 길찾기는 부제 아래, 버스·마이는 `TAB_TITLE_CLASS`(ui.tsx)로 맞춥니다. 새 탭 화면도 이 규칙을 따릅니다.

## 5-2. Astryx (Meta 디자인 시스템, 일부만 씁니다)

- 쓰는 것: 스위치(`ui.tsx`의 `Toggle`), 스켈레톤(`LoadingSkeleton`), 하단 시트(`AddShortcutSheet`, 누를 때 불러옴), 구간 선택(마이 설정의 다크 모드 끄기·켜기·기기 설정). 나머지(하단 탭, 히어로, 토스트, 시간 선택 상자 등)는 직접 만든 것을 유지합니다. 토스트는 Astryx에 성공 종류와 위쪽 가운데 자리가 없어 바꾸지 않았습니다.
- 색·모서리·글꼴은 `src/astryxTheme.ts`가 앱 색 변수(`--c-*`)를 가리킵니다. 그래서 다크 모드·색약 모드가 변수만 바꿔 따라옵니다. Astryx 컴포넌트를 더 쓸 때도 새 색을 따로 만들지 말고 이 파일에서 이어 줍니다.
- 앱 전체를 `AstryxRoot`(`components/AstryxRoot.tsx`)가 감쌉니다. html.dark 클래스를 지켜보다 Astryx 모드를 맞춥니다.
- CSS 층 순서: `src/styles/layers.css`를 `main.tsx` 맨 위에서 먼저 불러옵니다(`reset, tw-preflight, astryx-base, astryx-theme`). `index.css`에서 Tailwind `@tailwind base`는 `@layer tw-preflight` 안에 있습니다. 층 밖에 두면 Astryx 컴포넌트 모양을 조용히 덮어씁니다. Tailwind 클래스는 층 밖이라 Astryx 값을 이깁니다(크기·모서리를 `className`으로 정해도 됩니다).
- neutral 테마의 `theme.css`·`fonts.css`(Figtree, 한글 없음)는 불러오지 않습니다.
- 크기: 첫 화면 JS가 gzip 기준 약 165KB에서 약 355KB로, CSS가 약 8KB에서 약 62KB로 늘었습니다. Astryx 컴포넌트를 늘리기 전에 이 비용을 먼저 봅니다. 하단 시트처럼 늦게 보이는 것은 `lazy`로 부릅니다.
- Astryx는 베타(0.7.x)이고 React 19 이상이 필요합니다. 올릴 때 `npm run typecheck`, `lint`, `test`, `build`와 마이 화면(설정 서랍, 바로가기 시트)을 라이트·다크 둘 다 확인합니다.

## 6. 현재 상태 (일부러 꺼 둔 것)

- 로그인·회원가입: 꺼짐. 로그인 없이 앱이 바로 열립니다. `AuthScreen`과 supabase auth 코드는 남겨 둠
- 교통카드(`CardScreen`): 하단 탭에서 숨김
- 숨겨 둔 화면(`CardScreen`, `RegionModal`, `AuthScreen`)은 옛 원시 색(`slate-*` 등)을 아직 쓴다. 다크 모드(7단계)에서 바꾸지 않았다 — 되살릴 때 색 이름으로 바꿔야 한다.
- 지역 설정: "개발 중" 안내만 표시
- 길찾기: 직행만 계산합니다(갈아타는 경로 없음). 출발지는 정류장 이름이나 "현재 위치에서 출발"(근처 500m 안 정류장 5개까지, 직선거리)입니다. 걷는 시간은 없습니다. 상세는 5-1장 "길찾기"
- 하차 알림: 앱이 열려 있을 때만 동작 (진동 + 탭 안 알림, 아이폰 앱에서는 기기 진동 + 시스템 알림 배너). 백그라운드 푸시 없음

이 항목들은 사용자가 요청하기 전에 켜거나 고치지 않습니다.

**앞으로의 계획**: 6단계(히어로 시간대 전환 + 다음 배차·운행 종료)와 7단계(다크 모드)는 구현을 마쳤고 사용자 폰 확인과 병합을 기다립니다(`design-stage-6`, `design-stage-7`. 7단계 브랜치는 6단계 위에서 시작했다. 결정은 `DESIGN.md` 12장 "6단계"·"7단계"). 8단계(길찾기 켜기)가 `DESIGN.md` 10장 "앞으로의 계획"에 있습니다. 사용자가 요청했으므로 해당 단계에서 켜거나 고칩니다. 단계마다 "먼저 사용자에게 확인할 것"의 답을 받은 뒤 시작하고, 끝나면 이 목록을 고칩니다.

## 7. 코드 규칙

- **React 훅을 `map` 안에서 부르지 않습니다.** 목록 항목마다 훅이 필요하면 하위 컴포넌트로 뺍니다(예: `FavoriteArrivalInfo`).
- **`setInterval`, 이벤트 리스너는 반드시 정리(cleanup)합니다.**
- **간격은 8의 배수만 씁니다**(padding·margin·gap·위치 띄움: 0, 8, 16, 24, 32px…, Tailwind로는 `2`·`4`·`6`·`8`·`10`·`12`). 크기·모서리·누르는 영역용 음수 값은 예외입니다(`DESIGN.md` 6장).
- **색은 토큰만 씁니다**(7단계부터 모든 토큰이 CSS 변수라 다크 모드가 변수만 바꿔 동작한다. 새 색은 `index.css`의 `:root`와 `html.dark`에 함께 정하고 `node scripts/contrast-check.mjs`로 대비를 계산한다. **흰 글자가 올라가는 파란 면은 `bg-brand-fill`, 파란 글자·아이콘·테두리는 `brand`** — 다크에서 `brand`만 밝아진다)(`brand`, `brand-fill`, `canvas`, `surface`, `line`, `ink`, `muted`, `faint`, `pending`, `live`(글자)·`live-icon`(아이콘)·`live-bright`(점), `delay`, `route-main-soft`, `route-branch-soft`(노선 배지 바탕, 글자는 `ink`), `danger`, `star`, `DESIGN.md` 4장). `slate-*`, `blue-*` 같은 원시 색을 새로 쓰지 않습니다. 색약 모드 대체 색은 `index.css`의 토큰 클래스 규칙에 겁니다. 색을 바꾸면 `scripts/contrast-check.mjs`(라이트·다크·색약 네 조합, 값은 `index.css`에서 읽음)로 대비를 다시 계산합니다.
- **모바일 기준입니다.** hover 스타일을 쓰지 않고 `active:`만 씁니다. 누르는 요소는 44×44px 이상입니다.
- **수백 줄이 될 수 있는 목록은 `LongList`로 그립니다**(노선 454개, 정류장 약 2,600개). 전부 그리면 아이폰에서 탭 전환이 0.5초쯤 멈춥니다. 속도를 확인할 때도 운영과 같은 개수의 데이터를 넣습니다(`DESIGN.md` 12장 "탭 반응 지연").
- **화면이 흔들리지 않게 합니다.** 바뀌는 숫자에는 `tabular-nums`, 로딩·값·오류 상태는 같은 높이를 씁니다.
- **움직임은 `src/styles/motion.css`의 변수와 클래스만 씁니다**(`DESIGN.md` 6장 "움직임"). 버튼은 `press`, 한 카드 안의 행은 `press-row`, 서랍·시트·팝업은 `Overlay`, 화면 전환은 `ScreenStack`, 헤더는 `AppHeader`입니다. `transition-all`과 화면마다 직접 쓴 시간·곡선은 쓰지 않습니다. 시간을 바꾸면 `lib/motion.ts`의 `MOTION_MS`도 함께 바꿉니다.
- **화면 안에 `fixed` 요소를 직접 그리지 않습니다.** 화면 전환 층(`ScreenStack`)이 움직일 때 함께 밀립니다. `Overlay`를 쓰면 `#overlay-root`에 그려집니다. 새 스크롤 상자에는 `data-scroll-root`를 붙여야 헤더 접기와 "맨 위로"가 동작합니다.
- **새 글자 크기는 `rem`으로** 씁니다. px 값은 "큰 글씨" 설정을 따라가지 않습니다.
- **`showToast`는 종류(`success`·`error`·`info`)를 꼭 적습니다.** 기본값이 없습니다. 예전에는 기본이 성공이라 실패 문구에 초록 체크가 붙었습니다.
- **노선 번호와 정류장 표시는 `RouteBadge`·`StationBadge`(ui.tsx)를 씁니다.** 노선 한 줄의 글은 `lib/routeLabel.ts`("○○ 방면", "○○ 출발")입니다. 예외: 버스 검색 화면의 결과 목록은 사용자 요청으로 예전 모양(진한 색 배지, "기점 → 종점", 파란 핀)입니다(`DESIGN.md` 12장 "버스 검색 화면 되돌리기"). 홈 "다른 즐겨찾기"의 노선 배지도 같은 진한 색입니다(`RouteBadge`의 `solid`).
- **상태는 색만으로 구분하지 않습니다.** 아이콘과 글자를 함께 씁니다(색약 모드 대응).
- 주석은 한국어로, "무엇"보다 "왜"를 씁니다. 기존 코드의 설명 주석은 근거가 담겨 있으니 지우지 않습니다. 동작을 바꾸면 주석도 함께 고칩니다.
- import 경로는 `@/` 별칭을 씁니다.

## 8. iOS 홈 화면 앱(PWA) 주의

- 안전영역은 `index.css`의 유틸리티를 씁니다: 위쪽 `pt-safe-0`(머리글), `top-safe-4`(바로보기 안내 띠), `top-safe-16`(토스트), 아래쪽 `pb-nav-safe`(하단 탭), `pb-nav-clear`(스크롤 영역 끝). 예전 `pt-safe-16`/`pt-safe-14`는 쓰는 곳이 없어져 5단계에서 지웠습니다.
- **`env(safe-area-inset-bottom)`을 `min()`/`max()` 안에 넣지 않습니다.** iOS standalone에서 값이 비정상적으로 커집니다. 하단은 `pb-nav-safe`(홈 화면 앱 여부로 분기한 고정값)를 씁니다. 홈 화면 앱 여부는 display-mode와 `html.ios-standalone`(`main.tsx`가 `navigator.standalone`으로 붙임) 두 가지로 가립니다. display-mode만으로는 실기기에서 맞지 않은 적이 있습니다.
- **상태바 방식 `black-translucent`와 페이지 높이 `100vh`는 한 묶음입니다. 하나만 바꾸지 않습니다.** `black-translucent`(`index.html`)는 앱을 화면 맨 위부터 그려 서랍·시트의 어두운 배경이 상태바 줄까지 덮습니다. 대신 iOS가 앱을 상태바 높이(47pt)만큼 짧게 띄워, 페이지 높이가 `100%`나 `100dvh`면 맨 아래에 흰 띠가 남고 하단 탭이 떠 보입니다. `html.ios-standalone`에서 `html`과 `body`가 처음 그릴 때부터 `100vh`면 iOS가 약 1초 안에 앱을 화면 끝까지 늘립니다(`index.css`). 표시는 `index.html`의 스크립트가 CSS보다 먼저 붙입니다. 나중에 JS로 높이를 늘리는 것은 실기기에서 효과가 없었습니다. 가상 아이폰(iOS 26.5)에서 잰 값과 예비 방법은 `DESIGN.md` 12장에 있습니다. 상태바 방식을 바꾸면 홈 화면 앱을 다시 추가해야 하지만, 높이(CSS)는 앱을 다시 열면 반영됩니다.
- `theme-color` meta는 `media` 조건 없이 하나만 둡니다. 다크 색은 스크립트와 `applyThemeColor`가 그 하나를 바꾸고, 서랍·시트·팝업(`Overlay`)이 열린 동안은 `lib/statusBarTint.ts`가 어두운 배경 농도로 바꿉니다(Safari 탭 주소창용. 홈 화면 앱에서는 쓰이지 않습니다).
- 핀치 확대는 `touch-action`으로 막혀 있습니다. 앱 셸이 `position: fixed`라 확대하면 화면이 깨지기 때문입니다.
- 레이아웃을 바꾸면 Safari 탭과 홈 화면 앱 두 가지에서 모두 확인해야 합니다. 직접 확인할 수 없으면 사용자에게 확인을 요청합니다.

## 8-1. 아이폰 앱(Capacitor)

- 웹 코드를 그대로 앱에 넣습니다. 화면은 `src/`에서만 고치고, `ios/`에는 앱 설정(권한 문구, 아이콘, 시작 화면)만 둡니다. 웹(Vercel) 배포는 그대로 유지합니다.
- 앱인지 웹인지는 `Capacitor.isNativePlatform()`으로 가립니다. 앱에서는 서비스워커를 등록하지 않고, 즐겨찾기 "홈 화면 바로가기" 버튼을 숨기고, `html.ios-standalone`을 붙여 홈 화면 앱과 같은 아래쪽 여백을 씁니다.
- 앱에서는 `theme-color`가 통하지 않습니다. 상태바 글자색은 `applyAppearance`가 `SystemBars`로 맞춥니다.
- 앱 안의 웹 화면에는 `Notification`과 `navigator.vibrate`가 없습니다. 그래서 `lib/nativeBridge.ts`가 앱에서만 아이폰 기본 기능으로 대신합니다: 진동은 `@capacitor/haptics`(패턴을 한 번씩 풀어서), 알림은 `@capacitor/local-notifications`(앞에 떠 있어도 배너가 뜨게 `foreground: true`). 웹에서는 이 함수들이 아무것도 안 하고 `false`를 돌려줘 예전 웹 방식으로 이어집니다. 알림 권한 상태는 앱에서 비동기로만 알 수 있어 화면(마이·알림)이 처음에 "default"로 그리고 실제 값으로 바꿉니다(`initialNotificationPermission`, `currentNotificationPermission`). 플러그인을 더하면 `npm run ios:sync`가 `ios/App/CapApp-SPM/Package.swift`를 고치므로 그 변경도 함께 올립니다. 하차 알림 감시는 JS가 도는 동안만 일하므로 앱을 닫거나 오래 백그라운드에 두면 울리지 않습니다.
- Mac은 파일 이름의 대소문자를 구분하지 않습니다. 대소문자만 다른 파일을 만들면 아이폰 앱 빌드가 실패합니다.
- 앱의 저장소(localStorage)는 웹과 따로입니다. 웹에서 저장한 즐겨찾기는 앱으로 넘어오지 않습니다.
- 앱 ID `kr.busstop.jeonju`는 스토어에 올린 뒤에는 바꿀 수 없습니다.

## 9. 작업 방식

- 대답과 보고는 **한국어 존댓말**로 합니다.
- 진행 보고와 작업 요약은 **어려운 용어 없이 쉬운 말로** 합니다. 무엇을 바꿨고, 화면에서 무엇이 달라지는지 위주로 씁니다.
- **디자인·UI 작업은 완성도가 최우선입니다.** 간격, 정렬, 상태별 표시까지 빠짐없이 맞춥니다.
- 큰 작업은 `DESIGN.md` 10장의 단계를 따릅니다. 단계마다 따로 커밋하고, 끝나면 그 단계의 완료 기준을 하나씩 확인해 보고합니다.
- 범위 밖의 기능을 몰래 추가하거나 바꾸지 않습니다. 필요해 보이면 먼저 제안합니다.
- "버그 찾아줘", "코드 검토해줘" 같은 요청에는 `busssss-bug-hunter` 스킬이 있으면 그것을 씁니다. 찾은 문제는 심각도 순으로 보고하고, 사용자가 승인한 항목만 고칩니다.
- 이전 버그 조사 기록은 `BUG_REPORT.md`에 있습니다. 이미 고친 항목이 섞여 있을 수 있으니 코드와 대조해서 봅니다.
