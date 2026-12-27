import type { Favorite } from "@/types";

/**
 * 예전에 첫 실행 때 넣어 두던 예시 즐겨찾기("집", "회사", "출근").
 *
 * 실제로 없는 ID(s1, s8, r1)라 눌러도 아무 정보가 나오지 않는데, 진짜 저장한 것처럼
 * 보였다. 이제 넣지 않는다. 앱은 열자마자 목록을 저장하므로 예전 사용자에게는 이미
 * 저장돼 있어서, 손대지 않은 예시만 읽을 때 뺀다. 이름을 바꾼 것은 사용자가 만진
 * 것이라 지우지 않는다.
 */
const EXAMPLES = [
  { id: "f1", refId: "s1", label: "집" },
  { id: "f2", refId: "s8", label: "회사" },
  { id: "f3", refId: "r1", label: "출근" },
];

export function withoutExamples(favorites: Favorite[]): Favorite[] {
  return favorites.filter(
    (f) => !EXAMPLES.some((e) => e.id === f.id && e.refId === f.refId && e.label === f.label),
  );
}
