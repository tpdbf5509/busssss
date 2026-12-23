/**
 * 음성 안내(마이 → 메뉴 → 음성 안내).
 *
 * 켜 두면 하차 알림이 울릴 때 같은 내용을 소리 내어 읽어 준다. 버스 안에서는
 * 화면을 계속 보지 못하고 이어폰만 끼고 있는 일이 많아서다. 브라우저·앱 화면에
 * 들어 있는 음성 합성(speechSynthesis)만 쓰고, 서버나 외부 API는 쓰지 않는다.
 *
 * 읽을 문장은 순수 함수(buildDropoffSpeech)로 따로 만들어 시험한다.
 */

import { loadSettings } from "@/lib/appSettings";

/** 이 기기에서 음성 합성을 쓸 수 있는지. 못 쓰면 설정을 켤 수 없게 한다. */
export function isVoiceGuideSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.speechSynthesis !== "undefined" &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

/**
 * 하차 알림이 울릴 때 읽을 문장.
 * stopsRemaining이 0 이하면 폴링 사이에 목표 정류장을 지나쳤을 수 있다. 알림
 * 팝업 문구(alertMonitorService)와 같은 기준으로 나눠서, 화면과 소리가 다른
 * 말을 하지 않게 한다.
 */
export function buildDropoffSpeech(targetStation: string, stopsRemaining: number): string {
  if (stopsRemaining > 0) {
    return `${targetStation} 하차까지 약 ${stopsRemaining}정거장 남았어요. 내릴 준비를 해 주세요.`;
  }
  return `${targetStation} 정류장에 이미 도착했거나 지나쳤을 수 있어요. 확인해 주세요.`;
}

/**
 * 문장을 소리 내어 읽는다. 읽던 것이 있으면 끊고 새로 읽는다(알림이 겹칠 때
 * 예전 문장이 뒤늦게 이어지면 헷갈린다). 지원하지 않거나 실패하면 false.
 * 소리 알림·진동처럼 보조 수단이라 실패해도 예외를 던지지 않는다.
 */
export function speak(text: string): boolean {
  if (!isVoiceGuideSupported() || !text) return false;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "ko-KR";
    synth.speak(utterance);
    return true;
  } catch (err) {
    console.debug("[voiceGuide] 음성 안내 실패:", err);
    return false;
  }
}

/** 읽고 있는 음성 안내를 멈춘다. 하차 알람을 끌 때 같이 부른다. */
export function stopSpeaking() {
  if (!isVoiceGuideSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch (err) {
    console.debug("[voiceGuide] 음성 안내 중지 실패:", err);
  }
}

/** 설정에서 음성 안내를 켰을 때만 읽는다. 하차 알림 감시가 부른다. */
export function speakIfEnabled(text: string): boolean {
  return loadSettings().voiceGuide ? speak(text) : false;
}
