import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMotionState, usePresent } from "@/hooks/usePresence";
import { MOTION_MS } from "@/lib/motion";
import { pushStatusBarScrim, scrimAlpha } from "@/lib/statusBarTint";

/** 앱 껍데기(App.tsx) 안의 자리. 화면 전환으로 움직이는 층 안에 두면 fixed가 그 층을 따라 밀린다. */
export const OVERLAY_ROOT_ID = "overlay-root";

type OverlayProps = {
  open: boolean;
  /** drawer: 오른쪽 서랍, sheet: 아래 시트(넓은 화면에서는 가운데 팝업), dialog: 가운데 팝업 */
  variant: "drawer" | "sheet" | "dialog";
  /** 어두운 배경을 눌렀을 때. 없으면 배경을 눌러도 닫히지 않는다. */
  onDismiss?: () => void;
  /** 층 순서 클래스. 서랍 z-50, 서랍에서 여는 시트 z-[55], 하차 알람 z-[100] */
  layerClass?: string;
  scrimClass?: string;
  panelClass: string;
  /** 바깥 상자에 더할 클래스(안쪽 여백 등) */
  className?: string;
  role?: string;
  labelledBy?: string;
  children: ReactNode;
};

/**
 * 서랍·시트·팝업의 배경과 판, 열고 닫는 움직임(styles/motion.css, 모션 지침 3.1~3.3).
 *
 * 예전에는 화면마다 배경과 판을 직접 그리고 조건이 풀리면 바로 지워서, 닫힐 때 움직임 없이
 * 사라졌다. 이제 open만 넘기면 닫히는 움직임까지 끝낸 뒤 지운다. 닫히는 동안에는 부모가
 * children을 비워도 마지막 내용을 그대로 보여 준다.
 */
export function Overlay(props: OverlayProps) {
  const exitMs = props.variant === "dialog" ? MOTION_MS.fast : MOTION_MS["panel-exit"];
  const present = usePresent(props.open, exitMs);
  if (!present) return null;
  return createPortal(
    <OverlayBody {...props} />,
    document.getElementById(OVERLAY_ROOT_ID) ?? document.body,
  );
}

function OverlayBody({
  open,
  variant,
  onDismiss,
  layerClass = "z-50",
  scrimClass = "bg-black/40 backdrop-blur-sm",
  panelClass,
  className = "",
  role,
  labelledBy,
  children,
}: OverlayProps) {
  const ref = useRef<HTMLDivElement>(null);
  const state = useMotionState(ref, open);

  // 열려 있는 동안 상태바 줄도 배경과 같은 농도로 어둡게 한다(lib/statusBarTint.ts).
  // 닫히는 움직임이 시작되면(open=false) 바로 원래 색으로 돌린다.
  useEffect(() => {
    if (!open) return;
    return pushStatusBarScrim(scrimAlpha(scrimClass));
  }, [open, scrimClass]);

  const kept = useRef(children);
  useLayoutEffect(() => {
    if (open) kept.current = children;
  });

  return (
    <div
      ref={ref}
      className={`overlay ${layerClass} ${className}`}
      data-variant={variant}
      data-state={state}
      inert={!open}
    >
      <div className={`overlay-scrim ${scrimClass}`} onClick={onDismiss} />
      <div className={`overlay-panel ${panelClass}`} role={role} aria-labelledby={labelledBy}>
        {open ? children : kept.current}
      </div>
    </div>
  );
}
