export type ToastType = "success" | "error" | "info";

/** 토스트 안의 버튼 하나. 지운 것을 되돌리는 데 쓴다. */
export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
  action?: ToastAction;
}

let toastListeners: ((toast: ToastItem) => void)[] = [];
/* 예전에는 id가 시각(ms)뿐이라, 같은 순간에 둘이 뜨면 번호가 겹쳤다. */
let sequence = 0;

/**
 * 화면 위쪽에 짧은 안내를 띄운다.
 *
 * type을 꼭 고른다. 예전에는 기본값이 success라, 종류를 적지 않은 실패·안내 문구
 * 13곳에 초록 체크가 붙어 성공한 것처럼 보였다.
 */
export function showToast(message: string, type: ToastType, action?: ToastAction) {
  sequence += 1;
  const toast: ToastItem = { id: `${Date.now()}-${sequence}`, message, type, action };
  toastListeners.forEach((l) => l(toast));
}

export function subscribeToast(listener: (toast: ToastItem) => void) {
  toastListeners.push(listener);
  return () => {
    toastListeners = toastListeners.filter((l) => l !== listener);
  };
}
