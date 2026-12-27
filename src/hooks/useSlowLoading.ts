import { useEffect, useState } from "react";

/** 이만큼 지나도 끝나지 않으면 기다리는 이유를 글로 알린다. */
const SLOW_MS = 2_000;

/**
 * 불러오기가 2초를 넘겼는지. 회색 상자만 오래 보이면 멈춘 것처럼 느껴져서
 * "도착 정보 확인 중"을 함께 보여 줄 때 쓴다. 금방 끝나면 글자가 번쩍이지 않게 false다.
 */
export function useSlowLoading(loading: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const id = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(id);
      setSlow(false);
    };
  }, [loading]);
  return loading && slow;
}
