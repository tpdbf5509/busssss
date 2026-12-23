import { defineTheme } from "@astryxdesign/core/theme";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";

/**
 * Astryx 컴포넌트(하단 시트, 스위치, 토스트, 스켈레톤, 구간 선택)가 앱 색을 그대로 쓰게 하는
 * 테마. 값은 index.css의 색 변수(--c-*)를 가리키는 문자열이라, 다크 모드·색약 모드·큰 글씨가
 * 변수만 바꿔 따라온다(CLAUDE.md 7장 "색은 토큰만"). Astryx 기본 색(light-dark)은 쓰지 않는다.
 * 앱의 다크는 html.dark 클래스로 정하고 Astryx는 Theme의 mode로 맞춘다(main.tsx).
 *
 * 아이콘 등 나머지는 neutral 테마를 그대로 이어받는다(extends).
 */
const c = (name: string, alpha?: number) =>
  alpha === undefined ? `rgb(var(--${name}))` : `rgb(var(--${name}) / ${alpha})`;

export const appTheme = defineTheme({
  name: "busstop",
  extends: neutralTheme,
  typography: {
    body: {
      family: '"Pretendard Variable", Pretendard',
      fallbacks:
        '-apple-system, BlinkMacSystemFont, system-ui, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif',
    },
  },
  tokens: {
    "--color-accent": c("c-brand-fill"),
    "--color-accent-muted": c("c-brand-soft"),
    "--color-on-accent": "#FFFFFF",
    "--color-background-surface": c("c-surface"),
    "--color-background-card": c("c-surface"),
    "--color-background-popover": c("c-surface"),
    "--color-background-body": c("c-canvas"),
    "--color-background-muted": c("c-line", 0.6),
    "--color-text-primary": c("c-ink"),
    "--color-text-secondary": c("c-muted"),
    "--color-text-disabled": c("c-faint"),
    "--color-text-accent": c("c-brand"),
    "--color-border": c("c-line"),
    // 꺼진 스위치 틀의 색(스위치 꺼짐이 이 토큰을 쓴다). 앱의 꺼짐 색 faint와 맞춘다.
    "--color-border-emphasized": c("c-faint"),
    // 꺼진 스위치 틀 등 조작 요소 테두리. 앱의 "꺼짐" 색(faint)과 같다.
    "--color-border-control": c("c-faint"),
    "--color-error": c("c-danger"),
    "--color-success": c("c-live-icon"),
    "--color-info": c("c-brand-fill"),
    /* 움직임도 앱 값과 맞춘다(styles/motion.css). --ease-move·--ease-exit는 앱 변수와 이름이
       같아서, 여기서 정하지 않으면 테마 안(= 앱 전체)에서 Astryx 값이 앱 값을 덮는다. */
    "--ease-standard": "cubic-bezier(0.4, 0, 0.2, 1)",
    "--ease-entrance": "cubic-bezier(0.16, 1, 0.3, 1)",
    "--ease-move": "cubic-bezier(0.4, 0, 0.2, 1)",
    "--ease-exit": "cubic-bezier(0.4, 0, 1, 1)",
    "--duration-fast-min": "80ms",
    "--duration-fast": "150ms",
    "--duration-fast-max": "160ms",
    "--duration-medium-min": "250ms",
    "--duration-medium": "300ms",
    "--duration-medium-max": "300ms",
    "--duration-exit": "200ms",
    "--radius-element": "12px",
    "--radius-container": "20px",
    "--radius-page": "28px",
  },
});
