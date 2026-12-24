import { useEffect, useRef, type ReactNode } from "react";
import { nextCompact, type CompactState } from "@/lib/motion";

/**
 * 스크롤하면 줄어드는 공통 얇은 헤더(DESIGN.md 8장, 모션 지침 3.4).
 *
 * canvas 바탕, 안전영역 + 3.5rem, 아래 선 없음. 내리면 접히고 올리면 펼쳐진다. 접힐 때 함께
 * 작아질 것에 클래스를 붙인다: 제목은 app-header-title, 원형 버튼 묶음은 app-header-icon
 * (오른쪽에 있으면 app-header-icon-end도). 움직임은 styles/motion.css에 있다.
 *
 * 화면을 다시 그리지 않도록 상태를 리액트가 아니라 data-compact 속성으로 바로 바꾼다.
 */
export function AppHeader({
  children,
  lower,
  rowClass = "gap-3",
}: {
  children: ReactNode;
  /** 제목 줄 아래에 함께 붙어 있는 내용(노선 상세의 운행 정보). 크기는 그대로 두고 따라 올라간다. */
  lower?: ReactNode;
  rowClass?: string;
}) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const header = ref.current;
    const scroller = header?.closest<HTMLElement>("[data-scroll-root]");
    if (!header || !scroller) return;
    let state: CompactState = { compact: false, anchor: 0 };
    const onScroll = () => {
      state = nextCompact(state, scroller.scrollTop, scroller.scrollHeight - scroller.clientHeight);
      header.toggleAttribute("data-compact", state.compact);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header ref={ref} className="app-header px-5 pt-safe-0 shrink-0">
      <span className="app-header-plate" aria-hidden="true" />
      <div className={`app-header-row h-14 flex items-center ${rowClass}`}>{children}</div>
      {lower && <div className="app-header-lower pb-3">{lower}</div>}
    </header>
  );
}
