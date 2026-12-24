import { easeMove, prefersReducedMotion, scrollDuration } from "@/lib/motion";

/** 요소마다 지금 돌고 있는 자동 이동을 멈추는 함수. 연달아 눌러도 겹쳐 돌지 않게 한다. */
const running = new WeakMap<Element, () => void>();

/**
 * 거리에 맞는 시간으로 부드럽게 스크롤한다(모션 지침 3.5).
 * 브라우저의 behavior: "smooth"는 시간과 곡선을 정할 수 없어 직접 만든다.
 * 사용자가 화면을 만지거나 휠·키보드로 움직이면 그 자리에서 바로 멈춘다.
 */
export function smoothScrollTo(el: HTMLElement, target: number): void {
  running.get(el)?.();

  const start = el.scrollTop;
  const distance = target - start;
  if (distance === 0) return;
  if (prefersReducedMotion()) {
    el.scrollTop = target;
    return;
  }

  const duration = scrollDuration(distance);
  let startedAt: number | null = null;
  let frame = 0;

  const events = ["touchstart", "wheel", "pointerdown", "keydown"] as const;
  const stop = () => {
    cancelAnimationFrame(frame);
    events.forEach((name) => window.removeEventListener(name, stop, true));
    running.delete(el);
  };
  const step = (now: number) => {
    startedAt ??= now;
    const t = (now - startedAt) / duration;
    el.scrollTop = start + distance * easeMove(t);
    if (t < 1) frame = requestAnimationFrame(step);
    else stop();
  };

  events.forEach((name) => window.addEventListener(name, stop, { capture: true, passive: true }));
  running.set(el, stop);
  frame = requestAnimationFrame(step);
}

/** 지금 보이는 화면을 맨 위로 올린다. 화면마다 스크롤 상자가 달라 내려가 있는 상자를 찾아 올린다. */
export function scrollScreenToTop(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>("[data-scroll-root]").forEach((el) => {
    if (el.scrollTop > 0 && !el.closest("[inert]")) smoothScrollTo(el, 0);
  });
}
