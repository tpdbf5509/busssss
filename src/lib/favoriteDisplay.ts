import type { Favorite } from "@/types";
import type { Route } from "@/types/route";

/**
 * 즐겨찾기의 이름과 둘째 줄(홈 "다른 즐겨찾기" 행 DESIGN.md 7-5, 마이 즐겨찾기 관리).
 *
 * 번호(label)와 사용자가 붙인 이름(nickname)은 따로 있다. 예전에는 이름을 바꾸면
 * label을 덮어써서 번호가 사라졌다. 그래서 마이 목록에 노선 번호가 없어지고,
 * 정류장 화면에는 "정류장번호 집"이 나왔다.
 */

/** 노선 번호. 노선이 없는 종류(정류장)는 빈 값이다. */
export function favoriteRouteNumber(fav: Favorite): string {
  if (fav.type === "station") return "";
  // 노선 즐겨찾기의 name은 "100번"이다. stop_route의 name은 정류장 이름이라 쓰지 않는다.
  return (fav.routeNumber ?? (fav.type === "route" ? fav.name.replace(/번$/, "") : "")).trim();
}

/** 정류장 번호. 정류장 즐겨찾기가 아니거나 번호를 모르면 undefined. */
export function favoriteArsId(fav: Favorite): string | undefined {
  const label = fav.label?.trim() ?? "";
  return fav.type === "station" && /^\d+$/.test(label) ? label : undefined;
}

/**
 * 예전 저장값을 지금 모양으로 맞춘다. 앱을 열 때 한 번 거친다(AppProvider).
 *
 * nickname이 없던 때 이름을 바꾼 즐겨찾기는 label에 이름이 들어 있다. 이름은
 * nickname으로 옮기고 label에는 번호를 되돌린다. 정류장 번호는 그때 덮어써져 알 수
 * 없으므로 "정류장"으로 둔다(번호 없는 정류장의 기본값과 같다).
 */
export function normalizeFavorite(fav: Favorite): Favorite {
  if (fav.nickname !== undefined) return fav;
  const label = fav.label?.trim() ?? "";
  if (fav.type === "station") {
    if (!label || label === "정류장" || /^\d+$/.test(label)) return fav;
    return { ...fav, label: "정류장", nickname: label };
  }
  const number = favoriteRouteNumber(fav);
  // 번호를 모르면(아주 옛 저장값) 무엇이 붙인 이름인지 가릴 수 없어 그대로 둔다.
  if (!number || !label || label === number) return fav;
  return { ...fav, label: number, nickname: label };
}

/** 이름을 붙인 즐겨찾기. 빈 이름이거나 원래 이름과 같으면 붙인 이름을 지운다. */
export function withNickname(fav: Favorite, nickname: string): Favorite {
  const next = { ...fav };
  delete next.nickname;
  const name = nickname.trim();
  return !name || name === favoriteTitle(next) ? next : { ...next, nickname: name };
}

/** 사용자가 이름을 붙였는지. */
export function hasCustomLabel(fav: Favorite): boolean {
  return !!fav.nickname?.trim();
}

/** 행의 이름(가운데 위). */
export function favoriteTitle(fav: Favorite, routeNumber?: string): string {
  if (hasCustomLabel(fav)) return fav.nickname!.trim();
  switch (fav.type) {
    case "stop_route":
      return fav.stopName ?? fav.name;
    case "route": {
      const number = routeNumber || favoriteRouteNumber(fav);
      return number ? `${number}번` : fav.name;
    }
    default:
      return fav.name;
  }
}

/**
 * 행의 둘째 줄(가운데 아래). 노선은 "{종점} 방면"이다. 정류장 즐겨찾기는 방면이
 * 없어서 정류장 번호를 쓴다. 이름 자리에 사용자가 붙인 이름이 들어갔으면 가려진
 * 원래 정류장 이름을 앞에 둔다.
 */
export function favoriteSubtitle(fav: Favorite, route?: Route): string {
  const custom = hasCustomLabel(fav);
  if (fav.type === "station") {
    const arsId = favoriteArsId(fav);
    if (custom) return fav.name;
    return arsId ? `정류장번호 ${arsId}` : "정류장";
  }
  const headsign = route?.end ? `${route.end} 방면` : "";
  if (fav.type === "stop_route" && custom) {
    return [fav.stopName ?? fav.name, headsign].filter(Boolean).join(" · ");
  }
  return headsign;
}
