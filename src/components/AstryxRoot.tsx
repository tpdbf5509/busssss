import { useEffect, useState, type ReactNode } from "react";
import { Theme } from "@astryxdesign/core/theme";
import { appTheme } from "@/astryxTheme";

/**
 * 앱 전체를 Astryx 테마로 감싼다. 앱의 다크 모드는 html.dark 클래스(appSettings.applyAppearance)가
 * 정하므로, 클래스가 바뀔 때마다 Astryx의 mode를 같이 맞춘다. 색은 astryxTheme.ts가 앱 색 변수를
 * 가리켜 이미 따라오지만, 브라우저 기본 입력 상자·스크롤바의 밝고 어두움(color-scheme)과 그림자는
 * mode를 따른다. 설정을 바꾸는 코드를 하나도 고치지 않아도 되게, 클래스를 지켜보는 쪽을 택했다.
 */
function readMode(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function AstryxRoot({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<"light" | "dark">(readMode);

  useEffect(() => {
    const observer = new MutationObserver(() => setMode(readMode()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    setMode(readMode());
    return () => observer.disconnect();
  }, []);

  return (
    <Theme theme={appTheme} mode={mode}>
      {children}
    </Theme>
  );
}
