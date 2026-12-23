import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDropoffSpeech,
  isVoiceGuideSupported,
  speak,
  speakIfEnabled,
  stopSpeaking,
} from "@/lib/voiceGuide";

describe("buildDropoffSpeech", () => {
  it("남은 정거장 수를 말한다", () => {
    expect(buildDropoffSpeech("전북대", 2)).toBe(
      "전북대 하차까지 약 2정거장 남았어요. 내릴 준비를 해 주세요.",
    );
  });

  it("지나쳤을 수 있으면 음수를 읽지 않고 확인을 부탁한다", () => {
    for (const n of [0, -2]) {
      const text = buildDropoffSpeech("전북대", n);
      expect(text).toBe("전북대 정류장에 이미 도착했거나 지나쳤을 수 있어요. 확인해 주세요.");
      expect(text).not.toContain("-");
    }
  });
});

describe("speak", () => {
  const speakFn = vi.fn();
  const cancelFn = vi.fn();

  function stubSynth() {
    vi.stubGlobal("window", { speechSynthesis: { speak: speakFn, cancel: cancelFn } });
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        lang = "";
        constructor(public text: string) {}
      },
    );
  }

  beforeEach(() => {
    speakFn.mockReset();
    cancelFn.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("음성 합성이 없으면 지원하지 않는다고 답하고 읽지 않는다", () => {
    vi.stubGlobal("window", {});
    expect(isVoiceGuideSupported()).toBe(false);
    expect(speak("안녕")).toBe(false);
    expect(() => stopSpeaking()).not.toThrow();
  });

  it("한국어로 읽고, 읽던 것은 먼저 끊는다", () => {
    stubSynth();
    expect(speak("안녕")).toBe(true);
    expect(cancelFn.mock.invocationCallOrder[0]).toBeLessThan(speakFn.mock.invocationCallOrder[0]);
    const utterance = speakFn.mock.calls[0][0] as { text: string; lang: string };
    expect(utterance).toMatchObject({ text: "안녕", lang: "ko-KR" });
  });

  it("빈 문장은 읽지 않는다", () => {
    stubSynth();
    expect(speak("")).toBe(false);
    expect(speakFn).not.toHaveBeenCalled();
  });

  it("합성 도중 예외가 나도 던지지 않고 false를 돌려 준다", () => {
    stubSynth();
    speakFn.mockImplementation(() => {
      throw new Error("not-allowed");
    });
    expect(speak("안녕")).toBe(false);
  });

  it("speakIfEnabled는 설정을 켠 경우에만 읽는다", () => {
    stubSynth();
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    expect(speakIfEnabled("안녕")).toBe(false);
    expect(speakFn).not.toHaveBeenCalled();
    store.set("busssss_settings_v1", JSON.stringify({ voiceGuide: true }));
    expect(speakIfEnabled("안녕")).toBe(true);
    expect(speakFn).toHaveBeenCalledTimes(1);
  });

  it("예전 저장값(voiceGuide 없음)은 꺼짐으로 읽는다", () => {
    stubSynth();
    vi.stubGlobal("localStorage", {
      getItem: () => JSON.stringify({ largeText: true }),
      setItem: () => {},
    });
    expect(speakIfEnabled("안녕")).toBe(false);
  });
});
