import { createContext, useContext } from "react";
import type { Favorite, AlertSetting } from "@/types";

/**
 * 컨텍스트 객체와 useApp 훅은 AppProvider.tsx가 아니라 이 파일에 둡니다.
 * 컴포넌트 파일이 컴포넌트 외의 값을 함께 export하면 Vite의 Fast Refresh가
 * 해당 모듈 갱신 시 상태를 보존하지 못합니다(react-refresh/only-export-components).
 * AppProvider.tsx는 AppProvider 컴포넌트만 export하도록 분리했습니다.
 * 예전 이름 AppContext.tsx는 이 파일과 대소문자만 달라, 둘을 구분하지 않는 Mac에서
 * 빌드가 실패했습니다. 대소문자만 다른 파일 이름은 쓰지 않습니다.
 */

/**
 * localStorage에서 저장된 데이터를 불러오지 못한 상황.
 *
 * 이때 화면에는 빈 목록이 대신 뜨는데, 그 사실을 사용자가 모르면
 * 목록을 건드리는 순간 원래 저장돼 있던 내용이 빈 목록으로 덮어써진다.
 * 그래서 조용히 넘기지 않고 배너로 알린다(StorageErrorBanner).
 *
 * `dismissed`는 "배너를 닫았다"는 뜻일 뿐, 저장 잠금과는 무관하다. 둘을 같이
 * 묶으면 배너를 닫는 순간 저장이 재개되고, 그 직후 앱이 자동으로 도는
 * 즐겨찾기 보정(SYNC_FAVORITE_*)만으로도 빈 목록이 원래 저장값을
 * 덮어쓴다 — 배너가 막으려던 사고를 배너 닫기가 여는 셈이었다.
 * 저장 재개는 오직 사용자가 직접 목록을 편집했을 때만 일어난다.
 */
export interface StorageLoadError {
  favorites: boolean;
  alerts: boolean;
  /** 사용자가 배너를 닫았는지 (저장 잠금 해제와는 무관) */
  dismissed: boolean;
}

/**
 * 최근에 열어 본 노선. 홈 화면 아래쪽 빈 공간을 채우는 용도라 화면에 필요한
 * 최소한만 담는다. 노선 정보 전체를 저장하면 저장값이 오래돼 실제 노선과
 * 어긋날 수 있으므로, 상세 화면 이동에 필요한 id와 표시용 값만 둔다.
 */
export interface RecentRoute {
  id: string;
  number: string;
  start: string;
  end: string;
  /** 마지막으로 연 시각(ms). 최신순 정렬과 오래된 항목 정리에 쓴다. */
  viewedAt: number;
}

export interface AppState {
  region: { sido: string; sigungu: string };
  favorites: Favorite[];
  recentRoutes: RecentRoute[];
  cardBalance: number;
  alerts: AlertSetting[];
  /** null이면 정상 로드됐거나 사용자가 안내를 확인한 상태 */
  storageError: StorageLoadError | null;
}

export type Action =
  | { type: "SET_REGION"; sido: string; sigungu: string }
  | { type: "ADD_FAVORITE"; favorite: Favorite }
  | { type: "REMOVE_FAVORITE"; id: string }
  /** 방금 지운 즐겨찾기를 원래 자리(index)에 되돌린다. */
  | { type: "RESTORE_FAVORITE"; favorite: Favorite; index: number }
  | { type: "ADD_RECENT_ROUTE"; route: Omit<RecentRoute, "viewedAt"> }
  /** 이름 붙이기. 번호(label)는 그대로 두고 nickname만 바꾼다. */
  | { type: "RENAME_FAVORITE"; id: string; nickname: string }
  /** "내 정류장" 고정/해제. 고정은 하나만 남고, stop_route만 고정된다. */
  | { type: "SET_FAVORITE_PIN"; id: string; pinned: boolean }
  /** 시간대별 "내 정류장" 지정. slot이 null이면 지정을 푼다. 같은 시간대는 하나만 남는다. */
  | { type: "SET_FAVORITE_COMMUTE"; id: string; slot: "morning" | "evening" | null }
  | { type: "SYNC_FAVORITE_ROUTE_ID"; id: string; tagoRouteId: string }
  | { type: "SYNC_FAVORITE_NODE_ID"; id: string; tagoNodeId: string }
  | { type: "CHARGE_CARD"; amount: number }
  | { type: "PAY_CARD"; amount: number }
  | { type: "ADD_ALERT"; alert: AlertSetting }
  | { type: "TOGGLE_ALERT"; id: string }
  | { type: "REMOVE_ALERT"; id: string }
  /**
   * 사용자가 하차 알림의 탄 버스를 고름. vehicleNo가 null이면 "잘 모르겠어요"
   * (모든 버스 기준)라 고정 키를 모두 지운다. 다시 고르기 대기도 끝난다.
   */
  | { type: "SET_ALERT_VEHICLE"; id: string; vehicleNo: string | null; boundAt: number }
  /**
   * 감시가 차량 고정을 풂(lib/dropoffAlert.ts의 해제 조건). 다음 탑승 때
   * 다시 고르기를 기다리는 상태가 된다. vehicleNo·boundAt은 풀기 전 값이라,
   * 그 사이 사용자가 새로 고정했으면 무시한다.
   */
  | { type: "RELEASE_ALERT_VEHICLE"; id: string; vehicleNo: string; boundAt: number | undefined }
  | { type: "DISMISS_STORAGE_ERROR" };

export interface AppContextValue {
  state: AppState;
  dispatch: React.Dispatch<Action>;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
