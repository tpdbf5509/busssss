import { useEffect, useState } from "react";
import { fetchNextStopNames } from "@/services/nextStopService";

const EMPTY: ReadonlyMap<string, string> = new Map();

/**
 * 정류장 검색 결과에 붙일 "다음 ○○". 늦게 오거나 실패하면 빈 값이라, 목록은 번호만으로
 * 먼저 보인다. 부르는 쪽은 검색 결과(많아야 30개)만 넘긴다. 전체 정류장 목록(약
 * 2,600개)에는 요청이 너무 늘어 쓰지 않는다.
 */
export function useNextStopNames(nodeIds: string[]): ReadonlyMap<string, string> {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(EMPTY);
  const key = nodeIds.join(",");

  useEffect(() => {
    if (!key) {
      setNames(EMPTY);
      return;
    }
    let cancelled = false;
    fetchNextStopNames(key.split(","))
      .then((map) => {
        if (!cancelled) setNames(map);
      })
      .catch((error) => {
        // 구분을 돕는 글일 뿐이라 실패해도 알리지 않는다. 번호는 이미 보인다.
        console.debug("[정류장] 다음 정류장 조회 실패", error);
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return names;
}
