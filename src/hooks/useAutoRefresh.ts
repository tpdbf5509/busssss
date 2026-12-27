import { useCallback, useEffect, useRef } from "react";
import { ARRIVAL_REFRESH_MS } from "@/lib/arrivalFreshness";

/**
 * 화면이 보이는 동안 도착 정보를 20초마다 새로 받는다(정류장 화면, 길찾기).
 * 홈 카드는 신뢰도 추적까지 하는 useArrivalInfo를 쓴다.
 *
 * - key가 정해지면 바로 한 번, 그다음 20초마다 부른다. null이면 부르지 않는다.
 * - 화면이 숨겨지면 멈추고, 다시 보이면 바로 한 번 부른다.
 * - refresh가 받는 isCancelled는 key가 바뀌거나, 화면을 떠나거나, 더 새로운 갱신이
 *   시작되면 true다. 늦게 온 옛 응답이 새 값을 덮지 않게 결과를 쓰기 전에 확인한다.
 * - 돌려주는 함수를 부르면 기다리지 않고 바로 한 번 더 받는다("다시 시도" 버튼).
 */
export function useAutoRefresh(
  key: string | null,
  refresh: (isCancelled: () => boolean) => void,
): () => void {
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  });

  const runRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (key === null) return;

    let latest = 0;
    const run = () => {
      if (document.visibilityState === "hidden") return;
      latest += 1;
      const mine = latest;
      refreshRef.current(() => mine !== latest);
    };

    runRef.current = run;
    run();
    const id = setInterval(run, ARRIVAL_REFRESH_MS);
    document.addEventListener("visibilitychange", run);

    return () => {
      latest += 1;
      runRef.current = () => {};
      clearInterval(id);
      document.removeEventListener("visibilitychange", run);
    };
  }, [key]);

  return useCallback(() => runRef.current(), []);
}
