/**
 * 서랍·시트·팝업이 열려 있는 동안 상태바 줄 색을 어두운 배경(scrim)과 같은 농도로 맞춘다.
 *
 * 왜: iOS 홈 화면 앱은 상태바 방식이 default라(index.html) 웹 화면이 상태바 줄 아래에서 시작한다.
 * 어두운 배경이 줄까지 덮지 못해 시트를 열면 맨 위에 밝은 띠가 그대로 남았다(사용자 캡처).
 * 줄은 앱이 그릴 수 없고 theme-color로만 칠해지므로, 열려 있는 동안 theme-color를 배경을
 * 덮은 모양의 색으로 바꾼다. 닫히면 원래 값으로 돌린다. 웹 브라우저(Safari 탭·안드로이드)는
 * 주소창 색이 바로 바뀐다. 홈 화면 앱이 이 변경을 바로 반영하는지는 실기기 확인이 필요하다.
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
