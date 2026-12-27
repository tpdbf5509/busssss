import { useEffect, useRef, useState } from "react";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import { subscribeToast, type ToastItem } from "@/lib/toastStore";
import { useMotionState, usePresent } from "@/hooks/usePresence";
import { MOTION_MS } from "@/lib/motion";

/** 화면에 머무는 시간. 지나면 사라지는 움직임을 시작한다. */
const TOAST_MS = 3000;
/** 버튼("되돌리기")이 있으면 읽고 누를 시간을 더 준다. */
const TOAST_ACTION_MS = 6000;

export function ToastContainer() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    return subscribeToast((toast) => setToasts((prev) => [...prev, toast]));
  }, []);

  return (
    // 홈의 얇은 헤더 아래에 띄운다(top-safe-16). 헤더 버튼을 가리지 않게 한다.
    // 3단계에서 하단 탭 위로 옮겨 봤지만, 사용자 결정으로 다시 위쪽에 둔다
    // (DESIGN.md 12장 3단계).
    <div className="fixed top-safe-16 left-1/2 -translate-x-1/2 z-[60] flex flex-col gap-2 w-full max-w-sm px-4">
      {toasts.map((toast) => (
        <ToastCard
          key={toast.id}
          toast={toast}
          onGone={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
        />
      ))}
    </div>
  );
}

function ToastCard({ toast, onGone }: { toast: ToastItem; onGone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(true);
  const motion = useMotionState(ref, open);
  const present = usePresent(open, MOTION_MS.fast);

  useEffect(() => {
    const id = setTimeout(() => setOpen(false), toast.action ? TOAST_ACTION_MS : TOAST_MS);
    return () => clearTimeout(id);
  }, [toast.action]);

  /* 사라지는 움직임이 끝나면 목록에서 뺀다. */
  const onGoneRef = useRef(onGone);
  onGoneRef.current = onGone;
  useEffect(() => {
    if (!present) onGoneRef.current();
  }, [present]);

  const Icon =
    toast.type === "success"
      ? CheckCircle2
      : toast.type === "error"
      ? AlertCircle
      : Info;
  /* 아이콘 색은 4-2 토큰: 완료는 실시간 초록, 실패는 danger(아이콘이라
     빨강 허용), 안내는 brand. 예전 -500 원색은 흰 바탕 대비가 모자랐다.
     완료 아이콘은 4단계에서 진한 live(emerald-700)였는데, 녹색 복원 작업에서
     디자인 작업 전 값인 밝은 live-bright(emerald-500)로 되돌렸다. 글자가 아닌
     아이콘이고, 종류는 아이콘 모양(체크·느낌표·i)과 옆 문구로도 구분된다. */
  const color =
    toast.type === "success"
      ? "text-live-bright"
      : toast.type === "error"
      ? "text-danger"
      : "text-brand";
  return (
    <div
      ref={ref}
      data-state={motion}
      /* 흰 카드 + 1px line, 20px 모서리, float 그림자(6장: 하단 내비, 토스트). */
      className="toast flex items-center gap-4 bg-surface rounded-card shadow-float border border-line px-4 py-2"
    >
      <Icon className={`w-5 h-5 ${color} shrink-0`} aria-hidden="true" />
      <span className="text-body text-ink flex-1 min-w-0 line-clamp-2 break-keep [overflow-wrap:anywhere]">
        {toast.message}
      </span>
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            toast.action?.onClick();
            setOpen(false);
          }}
          /* 글자 한 줄(21px)을 위아래 12px씩 넓혀 누르는 영역 45px. */
          className="press relative shrink-0 text-body font-semibold text-brand before:content-[''] before:absolute before:-inset-x-2 before:-inset-y-3"
        >
          {toast.action.label}
        </button>
      )}
      <button
        onClick={() => setOpen(false)}
        aria-label="닫기"
        /* 아이콘 16px, ::before로 사방 14px 넓혀 누르는 영역 44px. */
        className="press relative text-faint active:text-muted before:content-[''] before:absolute before:-inset-3.5"
      >
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
    </div>
  );
}
