import { describe, expect, it } from "vitest";
import { blendWithBlack, scrimAlpha, tintedColor } from "@/lib/statusBarTint";

describe("statusBarTint", () => {
  it("검정을 덮은 색을 계산한다(라이트 canvas 위 40%)", () => {
    // 캡처에서 서랍 옆 어두운 면이 (148,149,150)이었다. 검정 40%를 덮어 60%만 남은 값이다.
    expect(blendWithBlack("#F7F8FA", 0.4)).toBe("#949596");
    expect(blendWithBlack("#F7F8FA", 0)).toBe("#F7F8FA");
    expect(blendWithBlack("#121212", 0.4)).toBe("#0B0B0B");
  });

  it("겹친 배경은 차례로 덮는다", () => {
    expect(tintedColor("#FFFFFF", [0.5, 0.5])).toBe(blendWithBlack(blendWithBlack("#FFFFFF", 0.5), 0.5));
    expect(tintedColor("#FFFFFF", [])).toBe("#FFFFFF");
  });

  it("scrim 클래스에서 불투명도를 읽는다", () => {
    expect(scrimAlpha("bg-black/40 backdrop-blur-sm")).toBe(0.4);
    expect(scrimAlpha("bg-black/60")).toBe(0.6);
    expect(scrimAlpha("bg-surface/80")).toBe(0);
  });
});
