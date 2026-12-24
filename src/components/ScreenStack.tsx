import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MOTION_MS, prefersReducedMotion } from "@/lib/motion";

type Layer = { screen: string; order: number; node: ReactNode };

/**
 * 화면 전환(모션 지침 3.7, styles/motion.css).
 *
 * 화면이 바뀌면 예전 화면을 바로 지우지 않고 움직임이 끝날 때까지 함께 그린다. 순서(order)가
 * 큰 화면은 오른쪽에, 작은 화면은 왼쪽에 있다고 보고 옮긴다. 그래서 뒤로 가기는 저절로 반대
 * 방향이 된다. 도중에 되돌아가면 남아 있던 층을 다시 써서 지금 위치에서 이어진다.
 * 떠나는 층은 inert라 누를 수 없고, 새 화면은 움직이는 중에도 바로 누를 수 있다.
 *
 * 층마다 자기 스크롤 상자다. 새 화면은 늘 맨 위에서 시작한다(예전에는 하나의 스크롤 상자를
 * 같이 써서 탭을 바꿀 때마다 맨 위로 되돌렸다).
 */
export function ScreenStack({
  screen,
  order,
  instant = false,
  children,
}: {
  screen: string;
  order: number;
  /** 이번 바뀜을 움직임 없이 한다. 다른 전환과 겹칠 때 쓴다(BusScreen). */
  instant?: boolean;
  children: ReactNode;
}) {
  const [current, setCurrent] = useState({ screen, order });
  const [leaving, setLeaving] = useState<Layer[]>([]);
  /** 새 화면이 출발할 자리. 한 번 그린 뒤 비워 가운데로 옮긴다. */
  const [from, setFrom] = useState<"left" | "right" | null>(null);
  const currentRef = useRef<HTMLDivElement>(null);

  const lastNode = useRef(children);
  useLayoutEffect(() => {
    lastNode.current = children;
  });

  /* 앱이 막 열린 순간의 바뀜(?favorite= 딥링크로 홈 → 버스)은 사용자가 옮긴 것이 아니다. */
  const settled = useRef(false);
  useEffect(() => {
    const id = setTimeout(() => {
      settled.current = true;
    }, 0);
    return () => clearTimeout(id);
  }, []);

  if (current.screen !== screen) {
    const skip = instant || !settled.current || prefersReducedMotion();
    const returning = leaving.some((l) => l.screen === screen);
    setLeaving(
      skip
        ? []
        : [...leaving.filter((l) => l.screen !== screen), { ...current, node: lastNode.current }],
    );
    setFrom(skip || returning ? null : order >= current.order ? "right" : "left");
    setCurrent({ screen, order });
  }

  useLayoutEffect(() => {
    if (!from) return;
    currentRef.current?.getBoundingClientRect(); // 출발 자리를 계산시켜야 거기서 움직인다
    setFrom(null);
  }, [from]);

  useEffect(() => {
    if (leaving.length === 0) return;
    /* 새 화면이 실제로 한 번 그려진 다음부터 잰다. 여기서 바로 재면, 그리기가 오래 걸린
       기기에서는 움직임이 시작되기도 전에 시간이 다 돼 화면이 뚝 바뀐다. */
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        timer = setTimeout(() => setLeaving([]), MOTION_MS.medium + 20);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [leaving]);

  /* 늘 순서대로 놓는다. 층의 앞뒤가 DOM에서 바뀌면 브라우저가 움직임과 스크롤을 처음부터 다시
     시작한다. */
  const layers = [
    ...leaving.map((l) => ({ ...l, active: false })),
    { screen, order, node: children, active: true },
  ].sort((a, b) => a.order - b.order || a.screen.localeCompare(b.screen));

  return (
    <div className="screen-stack">
      {layers.map((layer) => (
        <div
          key={layer.screen}
          ref={layer.active ? currentRef : undefined}
          className="screen-layer pb-nav-clear"
          data-scroll-root
          data-pos={layer.active ? (from ?? "center") : layer.order < order ? "left" : "right"}
          inert={!layer.active}
        >
          {layer.node}
        </div>
      ))}
    </div>
  );
}
