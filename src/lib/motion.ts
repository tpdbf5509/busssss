/**
 * 모션 값과 계산 (DESIGN.md 6장 "움직임"). 화면 없이 시험할 수 있는 순수 로직만 둔다.
 * 움직임 자체는 styles/motion.css가 맡는다.
 */

/** motion.css의 변수와 같은 값(ms). 사라지는 움직임이 끝난 뒤 지우는 시점에 쓴다. */
export const MOTION_MS = {
  fast: 150, // --motion-fast: 팝업·토스트 닫힘
  medium: 300, // --motion-medium: 화면 전환
  "panel-exit": 200, // --motion-panel-exit: 서랍·아래 시트 닫힘
} as const;

/** 기기 "동작 줄이기" 설정. 켜져 있으면 기다리거나 움직이지 않고 바로 끝낸다. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** 이동 거리에 따른 스크롤 시간(ms). 지침서 3.5 표. 2,000px부터 4,000px까지 750 → 900ms로 는다. */
export function scrollDuration(distance: number): number {
  const d = Math.abs(distance);
  if (d <= 100) return 150;
  if (d <= 300) return 220;
  if (d <= 600) return 320;
  if (d <= 1000) return 450;
  if (d < 2000) return 600;
  return Math.round(Math.min(900, 750 + ((d - 2000) / 2000) * 150));
}

/** --ease-move(cubic-bezier(0.4, 0, 0.2, 1))의 진행률. t와 결과 모두 0~1. */
export function easeMove(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const bezier = (p1: number, p2: number, u: number) =>
    3 * (1 - u) * (1 - u) * u * p1 + 3 * (1 - u) * u * u * p2 + u * u * u;
  // x(u)는 늘 커지기만 하므로 반씩 좁혀 t에 맞는 u를 찾는다.
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (bezier(0.4, 0.2, mid) < t) lo = mid;
    else hi = mid;
  }
  return bezier(0, 1, (lo + hi) / 2);
}

/** 상단 메뉴가 접혔는지와, 방향이 바뀐 것을 재는 기준 위치 */
export interface CompactState {
  compact: boolean;
  anchor: number;
}

/** 이만큼 한 방향으로 움직여야 바뀐다. 손가락 떨림에 메뉴가 들썩이지 않게 한다. */
const TURN_PX = 12;
/** 맨 위 근처에서는 늘 펼친다. */
const TOP_PX = 24;

/**
 * 스크롤 위치가 바뀔 때마다 부른다. 내리면 접고, 올리면 펼친다.
 * 맨 위·맨 아래를 넘어 튕기는 값은 잘라서 방향이 바뀐 것으로 읽지 않는다.
 */
export function nextCompact(state: CompactState, scrollTop: number, maxScroll: number): CompactState {
  const top = Math.min(Math.max(scrollTop, 0), Math.max(maxScroll, 0));
  if (top <= TOP_PX) return { compact: false, anchor: top };
  if (state.compact) {
    if (state.anchor - top >= TURN_PX) return { compact: false, anchor: top };
    return { compact: true, anchor: Math.max(state.anchor, top) };
  }
  if (top - state.anchor >= TURN_PX) return { compact: true, anchor: top };
  return { compact: false, anchor: Math.min(state.anchor, top) };
}
