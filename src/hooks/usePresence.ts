import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { prefersReducedMotion } from "@/lib/motion";

export type MotionState = "from" | "open" | "closed";

/** 닫힌 뒤에도 사라지는 움직임이 끝날 때까지(exitMs) 그려 둘지. 도중에 다시 열면 그대로 이어 간다. */
export function usePresent(open: boolean, exitMs: number): boolean {
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);

  useEffect(() => {
    if (open || !present) return;
    const id = setTimeout(() => setPresent(false), prefersReducedMotion() ? 0 : exitMs);
    return () => clearTimeout(id);
  }, [open, present, exitMs]);

  return open || present;
}

/**
 * 처음 그릴 때 한 번 시작 모양("from")을 브라우저에 계산시킨 뒤 "open"으로 바꾼다.
 * 이렇게 해야 transition이 시작 모양에서 출발한다. 키프레임을 쓰면 도중에 닫을 때 끝 모양으로
 * 튀었다가 사라진다.
 */
export function useMotionState(ref: RefObject<HTMLElement | null>, open: boolean): MotionState {
  const [entered, setEntered] = useState(false);
  useLayoutEffect(() => {
    ref.current?.getBoundingClientRect();
    setEntered(true);
  }, [ref]);
  return !open ? "closed" : entered ? "open" : "from";
}
