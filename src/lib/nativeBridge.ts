/**
 * 휴대폰 앱(Capacitor) 안에서만 쓰는 기기 기능: 진동과 시스템 알림.
 *
 * 앱 안의 웹 화면(WKWebView)에는 navigator.vibrate와 브라우저 Notification이
 * 없다. 그래서 하차 알림이 울려도 진동도 알림 배너도 나오지 않았다. 이 파일이
 * 아이폰 기본 기능(Haptics, LocalNotifications 플러그인)으로 대신 연결한다.
 *
 * 플러그인은 앱에서 처음 쓸 때만 불러온다(동적 import). 웹 화면에서는 이 파일의
 * 함수가 아무것도 하지 않고 false를 돌려주므로, 부르는 쪽이 웹 방식으로 이어 간다.
 */

import { Capacitor } from "@capacitor/core";

/** 휴대폰 앱 안에서 돌고 있는지. 웹(Safari·홈 화면 앱)에서는 false. */
export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch (err) {
    console.debug("[nativeBridge] 플랫폼 확인 실패:", err);
    return false;
  }
}

/**
 * navigator.vibrate 모양의 패턴([울림, 쉼, 울림, ...] ms)을 "울림 길이" 목록과
 * 그 뒤 기다릴 시간으로 풀어 준다. 아이폰 햅틱은 패턴 한 번에 못 주고 한 번씩
 * 불러야 해서 필요하다. 길이가 0 이하인 울림은 건너뛴다.
 */
export function vibrationSteps(pattern: number[]): { duration: number; waitAfter: number }[] {
  const steps: { duration: number; waitAfter: number }[] = [];
  for (let i = 0; i < pattern.length; i += 2) {
    const duration = pattern[i];
    if (!(duration > 0)) continue;
    const pause = pattern[i + 1];
    steps.push({ duration, waitAfter: pause > 0 ? pause : 0 });
  }
  return steps;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 앱에서 진동한다. 앱이 아니거나 실패하면 false(부르는 쪽이 웹 방식으로 넘어간다).
 * 울림 사이 쉬는 시간은 울림 길이만큼 더해서 기다린다 — 기다리지 않으면 아이폰이
 * 앞 울림이 끝나기 전에 다음 것을 무시한다.
 */
export async function nativeVibrate(pattern: number[]): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const { Haptics } = await import("@capacitor/haptics");
    for (const { duration, waitAfter } of vibrationSteps(pattern)) {
      await Haptics.vibrate({ duration });
      await sleep(duration + waitAfter);
    }
    return true;
  } catch (err) {
    console.debug("[nativeBridge] 진동 실패:", err);
    return false;
  }
}

/** 시스템 알림 권한을 브라우저 Notification과 같은 말(granted/denied/default)로 바꾼다. */
export function toNotificationPermission(display: string): NotificationPermission {
  if (display === "granted") return "granted";
  if (display === "denied") return "denied";
  return "default";
}

/** 앱의 시스템 알림 권한 상태. 앱이 아니면 null. */
export async function nativeNotificationPermission(): Promise<NotificationPermission | null> {
  if (!isNativeApp()) return null;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    const status = await LocalNotifications.checkPermissions();
    return toNotificationPermission(status.display);
  } catch (err) {
    console.debug("[nativeBridge] 알림 권한 확인 실패:", err);
    return "denied";
  }
}

/** 앱에서 알림 권한을 물어본다(이미 정했으면 묻지 않는다). 앱이 아니면 null. */
export async function requestNativeNotificationPermission(): Promise<boolean | null> {
  if (!isNativeApp()) return null;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    const current = await LocalNotifications.checkPermissions();
    if (current.display === "granted") return true;
    if (current.display === "denied") return false;
    const asked = await LocalNotifications.requestPermissions();
    return asked.display === "granted";
  } catch (err) {
    console.debug("[nativeBridge] 알림 권한 요청 실패:", err);
    return false;
  }
}

let notificationSeq = 0;

/**
 * 앱에서 시스템 알림을 바로 띄운다. 권한이 없으면 묻고, 거부면 false.
 * 앱이 열려 있어도 배너가 뜨도록 foreground를 켠다(기본은 앞에 있으면 숨긴다).
 * 아이디는 정수여야 해서 시각과 일련번호로 만든다(같은 알림이 서로 덮지 않게).
 */
export async function nativeNotify(title: string, body: string): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    if (!(await requestNativeNotificationPermission())) return false;
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    notificationSeq = (notificationSeq + 1) % 1000;
    await LocalNotifications.schedule({
      notifications: [
        {
          id: (Date.now() % 1_000_000_000) * 1000 + notificationSeq,
          title,
          body,
          foreground: true,
        },
      ],
    });
    return true;
  } catch (err) {
    console.debug("[nativeBridge] 시스템 알림 실패:", err);
    return false;
  }
}
