/**
 * 서랍·시트·팝업이 열려 있는 동안 상태바 줄 색을 어두운 배경(scrim)과 같은 농도로 맞춘다.
 *
 * 왜: Safari 탭은 웹 화면이 상태바·주소창 줄까지 닿지 않아, 시트를 열면 그 줄이 밝게 남는다.
 * 줄은 theme-color로만 칠해지므로, 열려 있는 동안 theme-color를 배경을 덮은 모양의 색으로 바꾸고
 * 닫히면 원래 값으로 돌린다. 홈 화면 앱은 이 값이 쓰이지 않는다. 앱이 상태바 줄까지 직접 그려
 * 어두운 배경이 줄을 덮는다(index.html 상태바 주석).
 */
import { THEME_COLOR } from "@/lib/appSettings";

/** "#RRGGBB"에 검정을 alpha(0~1)만큼 덮은 색. 검정 위 불투명도 alpha라 각 채널에 (1 - alpha)를 곱한다. */
export function blendWithBlack(hex: string, alpha: number): string {
  const a = Math.min(1, Math.max(0, alpha));
  const n = parseInt(hex.replace("#", ""), 16);
  const ch = (shift: number) =>
    Math.round(((n >> shift) & 0xff) * (1 - a))
      .toString(16)
      .padStart(2, "0");
  return `#${ch(16)}${ch(8)}${ch(0)}`.toUpperCase();
}

/** 여러 배경이 겹친 색(서랍 위에 시트). 아래 것부터 차례로 덮는다. */
export function tintedColor(base: string, alphas: readonly number[]): string {
  return alphas.reduce((color, a) => blendWithBlack(color, a), base);
}

/** scrim 클래스("bg-black/40 ...")에서 불투명도를 읽는다. 검정 배경이 아니면 0이다. */
export function scrimAlpha(scrimClass: string): number {
  const m = /(?:^|\s)bg-black\/(\d{1,3})(?:\s|$)/.exec(scrimClass);
  return m ? Math.min(100, Number(m[1])) / 100 : 0;
}

const open: Array<{ alpha: number }> = [];

/** 지금 화면 모드(html.dark)의 바탕색에 열린 배경을 겹쳐 theme-color를 맞춘다. */
export function syncStatusBarColor(): void {
  if (typeof document === "undefined") return;
  const dark = document.documentElement.classList.contains("dark");
  const base = dark ? THEME_COLOR.dark : THEME_COLOR.light;
  const color = tintedColor(
    base,
    open.map((o) => o.alpha),
  );
  for (const meta of Array.from(document.querySelectorAll('meta[name="theme-color"]'))) {
    meta.setAttribute("content", color);
  }
}

/** 배경이 열렸음을 알린다. 돌려주는 함수를 부르면 닫힘으로 돌린다. */
export function pushStatusBarScrim(alpha: number): () => void {
  if (alpha <= 0) return () => {};
  const entry = { alpha };
  open.push(entry);
  syncStatusBarColor();
  return () => {
    const i = open.indexOf(entry);
    if (i >= 0) open.splice(i, 1);
    syncStatusBarColor();
  };
}
