import type { Dispatch } from "react";
import type { Favorite } from "@/types";
import type { Action } from "@/store/appContext";
import { favoriteRouteNumber, favoriteTitle, hasCustomLabel } from "@/lib/favoriteDisplay";
import { showToast } from "@/lib/toastStore";

/** 토스트에 쓸 이름. 정류장+노선은 이름만으로 어느 버스인지 알 수 없어 번호를 붙인다. */
function removedName(fav: Favorite): string {
  const title = favoriteTitle(fav);
  const number = favoriteRouteNumber(fav);
  if (!number || (fav.type === "route" && !hasCustomLabel(fav))) return title;
  return `${title} ${number}번`;
}

/**
 * 즐겨찾기를 지우고, 무엇을 지웠는지와 "되돌리기"를 띄운다.
 *
 * 별이나 삭제 버튼은 한 번에 지워지는데 예전에는 "삭제했어요"만 떠서, 잘못 눌러도
 * 무엇이 사라졌는지 알 수 없었다. 되돌리면 자리·고정·시간대 지정까지 돌아온다.
 */
export function removeFavoriteWithUndo(
  dispatch: Dispatch<Action>,
  favorites: Favorite[],
  favorite: Favorite,
) {
  const index = favorites.findIndex((f) => f.id === favorite.id);
  dispatch({ type: "REMOVE_FAVORITE", id: favorite.id });
  showToast(`${removedName(favorite)} 즐겨찾기를 지웠어요`, "success", {
    label: "되돌리기",
    onClick: () => dispatch({ type: "RESTORE_FAVORITE", favorite, index }),
  });
}
