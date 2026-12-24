import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

/** 한 번에 그리거나 비우는 줄 수. 첫 화면(약 10줄)과 여유를 덮는다. */
const CHUNK = 20;
/** 화면 위아래로 이만큼 미리 그려 둔다. 빠르게 튕겨도 빈 자리가 보이지 않게 한다. */
const AHEAD_PX = 1200;
/** 아직 한 번도 그리지 않았을 때 어림잡는 한 줄 높이(min-h-16 + 선). */
const GUESS_ROW_PX = 65;

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

/**
 * 수백~수천 줄짜리 목록(노선 454개, 정류장 약 2,600개)을 보이는 근처만 그린다.
 *
 * 전부 그리면 아이폰에서 그 목록이 있는 화면에 들어가거나 나올 때마다 0.5초쯤 앱이 멈춘다.
 * 탭 버튼이 늦게 반응하고 화면 전환이 통째로 건너뛰어진 원인이었다(DESIGN.md 12장
 * "탭 반응 지연"). 20줄씩 묶어, 화면에서 먼 묶음은 같은 높이의 빈 상자로 둔다.
 *
 * 줄 사이 선은 묶음 안(divide-y)과 묶음 사이(바깥 상자의 divide-y)가 함께 그린다.
 * 그래서 바깥 상자에도 divide-y divide-line이 있어야 한다.
 */
export function LongList<T>({
  items,
  children,
}: {
  items: T[];
  /** 한 줄. key를 붙여 돌려준다. */
  children: (item: T) => ReactNode;
}) {
  const chunks = useMemo(() => {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
    return out;
  }, [items]);

  const [near, setNear] = useState<ReadonlySet<number>>(() => new Set([0]));
  const boxes = useRef<(HTMLDivElement | null)[]>([]);
  /** 그려졌던 묶음의 한 줄 높이. 빈 상자의 높이를 정할 때 쓴다(큰 글씨에서도 맞는다). */
  const rowPx = useRef(GUESS_ROW_PX);

  useLayoutEffect(() => {
    const first = boxes.current.findIndex((el, i) => el && near.has(i) && chunks[i]);
    const el = boxes.current[first];
    if (el) rowPx.current = el.offsetHeight / chunks[first].length;
  }, [near, chunks]);

  useEffect(() => {
    const els = boxes.current.slice(0, chunks.length).filter((el) => el !== null);
    if (els.length < 2) return;
    const observer = new IntersectionObserver(
      (entries) => {
        setNear((prev) => {
          const next = new Set(prev);
          for (const e of entries) {
            const i = Number((e.target as HTMLElement).dataset.chunk);
            if (e.isIntersecting) next.add(i);
            else next.delete(i);
          }
          return next;
        });
      },
      { root: scrollParent(els[0]), rootMargin: `${AHEAD_PX}px 0px` },
    );
    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [chunks.length]);

  return chunks.map((chunk, i) => {
    const drawn = near.has(i);
    return (
      <div
        key={i}
        ref={(el) => {
          boxes.current[i] = el;
        }}
        data-chunk={i}
        className="divide-y divide-line"
        style={drawn ? undefined : { height: chunk.length * rowPx.current }}
      >
        {drawn && chunk.map(children)}
      </div>
    );
  });
}
