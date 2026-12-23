import { beforeEach, describe, expect, it, vi } from "vitest";

/* 앱(Capacitor)과 웹을 가짜로 바꿔 가며 진동·시스템 알림 연결을 시험한다.
   플러그인 자체는 아이폰에서만 돌아서, 여기서는 "언제 무엇을 몇 번 부르는가"를 본다. */

const isNativePlatform = vi.fn();
const vibrate = vi.fn();
const schedule = vi.fn();
const checkPermissions = vi.fn();
const requestPermissions = vi.fn();

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => isNativePlatform() } }));
vi.mock("@capacitor/haptics", () => ({ Haptics: { vibrate: (o: unknown) => vibrate(o) } }));
vi.mock("@capacitor/local-notifications", () => ({
  LocalNotifications: {
    schedule: (o: unknown) => schedule(o),
    checkPermissions: () => checkPermissions(),
    requestPermissions: () => requestPermissions(),
  },
}));

const {
  isNativeApp,
  vibrationSteps,
  nativeVibrate,
  nativeNotify,
  nativeNotificationPermission,
  requestNativeNotificationPermission,
  toNotificationPermission,
} = await import("@/lib/nativeBridge");

beforeEach(() => {
  vi.useRealTimers();
  isNativePlatform.mockReset().mockReturnValue(true);
  vibrate.mockReset().mockResolvedValue(undefined);
  schedule.mockReset().mockResolvedValue({ notifications: [] });
  checkPermissions.mockReset().mockResolvedValue({ display: "granted" });
  requestPermissions.mockReset().mockResolvedValue({ display: "granted" });
});

describe("vibrationSteps", () => {
  it("웹 진동 패턴을 울림 길이와 뒤 쉬는 시간으로 푼다", () => {
    expect(vibrationSteps([350, 150, 350, 150, 350, 500])).toEqual([
      { duration: 350, waitAfter: 150 },
      { duration: 350, waitAfter: 150 },
      { duration: 350, waitAfter: 500 },
    ]);
  });

  it("마지막 울림 뒤에 쉬는 시간이 없어도, 길이 0 울림이 있어도 깨지지 않는다", () => {
    expect(vibrationSteps([200])).toEqual([{ duration: 200, waitAfter: 0 }]);
    expect(vibrationSteps([0, 100, 300, 50])).toEqual([{ duration: 300, waitAfter: 50 }]);
    expect(vibrationSteps([])).toEqual([]);
  });
});

describe("권한 값 바꾸기", () => {
  it("prompt 계열은 default, 나머지는 그대로", () => {
    expect(toNotificationPermission("granted")).toBe("granted");
    expect(toNotificationPermission("denied")).toBe("denied");
    expect(toNotificationPermission("prompt")).toBe("default");
    expect(toNotificationPermission("prompt-with-rationale")).toBe("default");
  });
});

describe("웹(앱이 아님)", () => {
  beforeEach(() => isNativePlatform.mockReturnValue(false));

  it("아무 것도 하지 않고 웹 방식으로 넘어가라는 신호만 준다", async () => {
    expect(isNativeApp()).toBe(false);
    expect(await nativeVibrate([300])).toBe(false);
    expect(await nativeNotify("제목", "내용")).toBe(false);
    expect(await nativeNotificationPermission()).toBeNull();
    expect(await requestNativeNotificationPermission()).toBeNull();
    expect(vibrate).not.toHaveBeenCalled();
    expect(schedule).not.toHaveBeenCalled();
  });
});

describe("앱: 진동", () => {
  it("패턴 길이만큼 햅틱을 순서대로 부르고 true", async () => {
    // 실제 시간으로 돌리되 짧은 패턴으로 시험한다(동적 import와 가짜 타이머가 엇갈린다).
    expect(await nativeVibrate([20, 10, 20, 10, 20, 5])).toBe(true);
    expect(vibrate.mock.calls).toEqual([[{ duration: 20 }], [{ duration: 20 }], [{ duration: 20 }]]);
  });

  it("햅틱이 실패하면 예외 대신 false", async () => {
    vibrate.mockRejectedValue(new Error("unavailable"));
    expect(await nativeVibrate([300])).toBe(false);
  });
});

describe("앱: 시스템 알림", () => {
  it("권한이 있으면 앞에 있어도 보이게(foreground) 바로 띄운다", async () => {
    expect(await nativeNotify("하차 알람", "전북대 2정거장 전")).toBe(true);
    expect(schedule).toHaveBeenCalledTimes(1);
    const [{ notifications }] = schedule.mock.calls[0] as [{ notifications: Record<string, unknown>[] }];
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ title: "하차 알람", body: "전북대 2정거장 전", foreground: true });
    expect(Number.isInteger(notifications[0].id)).toBe(true);
  });

  it("연달아 띄워도 알림 번호가 겹치지 않는다", async () => {
    await nativeNotify("a", "b");
    await nativeNotify("c", "d");
    const ids = schedule.mock.calls.map(
      ([o]) => (o as { notifications: { id: number }[] }).notifications[0].id,
    );
    expect(new Set(ids).size).toBe(2);
  });

  it("권한을 아직 안 정했으면 먼저 묻고, 허용하면 띄운다", async () => {
    checkPermissions.mockResolvedValue({ display: "prompt" });
    expect(await nativeNotify("a", "b")).toBe(true);
    expect(requestPermissions).toHaveBeenCalledTimes(1);
    expect(schedule).toHaveBeenCalledTimes(1);
  });

  it("거부 상태면 묻지도 띄우지도 않는다", async () => {
    checkPermissions.mockResolvedValue({ display: "denied" });
    expect(await nativeNotify("a", "b")).toBe(false);
    expect(requestPermissions).not.toHaveBeenCalled();
    expect(schedule).not.toHaveBeenCalled();
  });

  it("묻고 거부당하면 띄우지 않는다", async () => {
    checkPermissions.mockResolvedValue({ display: "prompt" });
    requestPermissions.mockResolvedValue({ display: "denied" });
    expect(await nativeNotify("a", "b")).toBe(false);
    expect(schedule).not.toHaveBeenCalled();
  });

  it("띄우다 실패하면 false", async () => {
    schedule.mockRejectedValue(new Error("boom"));
    expect(await nativeNotify("a", "b")).toBe(false);
  });

  it("권한 상태를 브라우저와 같은 말로 읽는다", async () => {
    checkPermissions.mockResolvedValue({ display: "prompt" });
    expect(await nativeNotificationPermission()).toBe("default");
    checkPermissions.mockResolvedValue({ display: "denied" });
    expect(await nativeNotificationPermission()).toBe("denied");
  });
});
