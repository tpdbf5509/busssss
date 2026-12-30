import { AlertTriangle, Inbox, Radio, Clock3, ArrowLeft, MapPin, RefreshCw } from "lucide-react";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Switch } from "@astryxdesign/core/Switch";
import {
  reliabilityChipKind,
  type ReliabilityChipKind,
  type ReliabilityState,
} from "@/lib/reliability";

/**
 * 탭 화면(버스, 마이) 머리글 제목. 홈 "BUS STOP"과 같은 높이에 둔다.
 *
 * 홈 제목은 제목 줄(3.5rem) 안에서 작은 글씨("전주시 ▾", Caption 줄 1.125rem)
 * 아래에 있는 두 줄 묶음(2.625rem)의 아랫줄이라, 제목 줄 가운데에 둔 다른
 * 화면 제목보다 약 7px 아래에 있었다. 실기기에서 탭을 오가면 검은 제목이 위아래로
 * 움직여 보였다(5단계 사용자 확인). 제목만 있는 화면은 제목 줄 아래쪽에 붙이고
 * 홈 묶음의 아래 여백((3.5 - 2.625) / 2 = 0.4375rem)에 가장 가까운 8px(0.5rem)만큼 띄운다. 모두 rem이라
 * 큰 글씨에서도 같이 맞는다. 길찾기는 홈처럼 부제를 제목 위에 둬서 맞춘다.
 */
export const TAB_TITLE_CLASS = "self-end mb-2 text-title text-ink";

/* 로딩 자리 표시. Astryx Skeleton을 쓴다(반짝임 움직임과 "움직임 줄이기" 설정 대응이 들어 있다).
   크기와 모서리는 예전처럼 호출하는 쪽의 Tailwind 클래스가 정한다(층 밖이라 Astryx 값을 이긴다).
   기본 모서리는 예전 rounded-xl(12px)과 같은 element(12px). */
export function LoadingSkeleton({ className = "" }: { className?: string }) {
  return <Skeleton radius={2} className={className} />;
}

export function ErrorState({
  onRetry,
  title = "정보를 불러오지 못했어요",
}: {
  onRetry: () => void;
  /** 무엇을 불러오지 못했는지. */
  title?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
      <div className="w-14 h-14 rounded-full bg-canvas flex items-center justify-center mb-4">
        <AlertTriangle className="w-7 h-7 text-danger" aria-hidden="true" />
      </div>
      {/* 글자 크기는 5장 토큰(제목 Body-strong, 안내 Body). 4단계에서 기본
          크기·text-sm을 토큰으로 바꿨다. 버튼은 다른 화면 버튼과 같은 full
          모서리, 높이 44px. */}
      <p className="text-body-strong text-ink mb-0">{title}</p>
      <p className="text-body text-muted mb-4">인터넷 연결을 확인하고 다시 시도해 주세요</p>
      <button
        onClick={onRetry}
        /* 글자는 surface다. 다크 모드에서 ink가 밝은 회색이라 흰 글자가 보이지 않았다. */
        className="press h-11 px-4 bg-ink text-surface rounded-full text-body active:bg-ink/90 flex items-center gap-2"
      >
        <RefreshCw className="w-4 h-4" aria-hidden="true" />
        다시 시도
      </button>
    </div>
  );
}

export function EmptyState({
  icon: Icon = Inbox,
  title,
  subtitle,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
      <div className="w-14 h-14 rounded-full bg-canvas flex items-center justify-center mb-4">
        <Icon className="w-7 h-7 text-faint" />
      </div>
      <p className="text-body-strong text-ink mb-0">{title}</p>
      {subtitle && <p className="text-body text-muted">{subtitle}</p>}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  /** 화면 읽기 프로그램이 읽을 이름. 옆에 보이는 글자는 스위치와 묶여 있지 않아,
   *  이게 없으면 "스위치, 꺼짐"만 읽혀 무엇을 켜는지 알 수 없었다(5단계). */
  label?: string;
}) {
  /* Astryx Switch. 이름은 화면에 보이지 않고(isLabelHidden) 읽기 프로그램에만 읽힌다. 켜짐 색은
     테마의 accent(= 앱 brand-fill), 꺼짐 틀은 control 테두리(= 앱 faint)로 이어 두었다(astryxTheme). */
  return <Switch label={label ?? "스위치"} isLabelHidden value={checked} onChange={(v) => onChange(v)} />;
}

/* ArrivalBadge(도착 분 배지)는 0단계에서 "쓰이지 않지만 지우지 않고 색만 토큰으로
   바꾼다"로 두었다. 5단계 정리에서 사용처가 0건인 것을 다시 확인하고 지웠다.
   도착 표시는 히어로(HeroArrivalCard)와 목록 칸(HomeScreen FavoriteArrivalInfo),
   정류장 상세 카드가 각자 맡는다. */

/* icon: 아이콘만 다른 색을 쓸 때. 예전에는 아이콘도 글자 색(text)을 그대로
   따랐다. 녹색 복원 작업에서 실시간 아이콘은 디자인 작업 전의 밝은 녹색
   (live-icon, emerald-600)으로 되돌렸고, 글자는 대비 때문에 진한 live에 남는다.
   지연 의심과 확인 중은 글자와 같은 색이다. */
const CHIP_CONTENT: Record<
  ReliabilityChipKind,
  { label: string; Icon: typeof Radio; text: string; bg: string; icon?: string }
> = {
  live: { label: "실시간", Icon: Radio, text: "text-live", bg: "bg-live-soft", icon: "text-live-icon" },
  delay: { label: "지연 의심", Icon: AlertTriangle, text: "text-delay", bg: "bg-delay-soft" },
  pending: { label: "확인 중", Icon: Clock3, text: "text-pending", bg: "bg-canvas" },
};

/**
 * 신뢰도 칩 한 개 (DESIGN.md 4-2).
 *
 * 높이 20px(1.25rem), 좌우 8px, 아이콘 12px. 모두 rem이라 큰 글씨에서 함께
 * 커진다. 상태는 색만이 아니라 아이콘과 글자로도 구분한다(색약 대응).
 *
 * onHero: 파란 히어로 카드 위에서는 틴트 배경이 묻혀서, 흰 배경에 상태 색
 * 글자를 쓴다(DESIGN.md 7-3).
 */
export function ReliabilityChip({
  kind,
  onHero = false,
}: {
  kind: ReliabilityChipKind;
  onHero?: boolean;
}) {
  const { label, Icon, text, bg, icon = "" } = CHIP_CONTENT[kind];
  return (
    <span
      className={`inline-flex items-center gap-2 h-5 px-2 rounded-full text-micro whitespace-nowrap ${text} ${
        onHero ? "bg-surface" : bg
      }`}
    >
      <Icon className={`w-3 h-3 shrink-0 ${icon}`} aria-hidden="true" />
      {label}
    </span>
  );
}

/**
 * A1. 도착정보 신뢰도 태그.
 * 색상만이 아니라 아이콘/문구로도 구분해서(B3 접근성) 실시간 GPS 기반인지
 * 배차표 기반 추정인지, 그리고 지연이 의심되는지를 알려줍니다.
 */
export function ReliabilityTag({
  reliability,
  onHero = false,
}: {
  reliability: ReliabilityState;
  onHero?: boolean;
}) {
  const kind = reliabilityChipKind(reliability);
  if (!kind) return null;
  return <ReliabilityChip kind={kind} onHero={onHero} />;
}

/**
 * 노선 번호 배지. 홈, 버스 검색, 정류장, 길찾기, 알림, 마이가 함께 쓴다.
 *
 * 예전에는 화면마다 진한 파랑(본선)·초록(분선) 면을 따로 그렸다. 목록마다 진한
 * 파랑이 되풀이돼 정작 곧 오는 버스가 눈에 띄지 않았고, 본선과 분선은 색으로만
 * 구분됐다. 바탕을 연한 색으로 낮추고, 분선이면 번호 아래에 "분선"을 적는다.
 *
 * solid는 버스 검색 결과와 같은 모양(진한 면 + 흰 번호, "분선" 글자 없음)이다. 홈
 * 즐겨찾기 줄만 쓴다(사용자 요청). 폭은 그대로라 정류장 배지와 이름 시작점이 맞는다.
 *
 * 번호는 자르지 않는다. 네 자리 번호까지 같은 폭(3.5rem)이고, 더 길면 배지가
 * 옆으로 늘어난다(예전 홈 배지는 1002번이 "1…"로 잘렸다).
 */
export function RouteBadge({
  number,
  isMain,
  size = "md",
  solid = false,
}: {
  number: string;
  isMain: boolean;
  solid?: boolean;
  /** md 높이 36px(목록 행), lg 높이 56px(정류장 도착 카드) */
  size?: "md" | "lg";
}) {
  return (
    <span
      className={`min-w-14 px-2 rounded-tile flex flex-col items-center justify-center shrink-0 ${
        size === "lg" ? "h-14" : "h-9"
      } ${
        solid
          ? `text-white ${isMain ? "bg-route-main" : "bg-route-branch"}`
          : `text-ink ${isMain ? "bg-route-main-soft" : "bg-route-branch-soft"}`
      }`}
    >
      <span className="text-body-strong font-bold leading-tight tabular-nums whitespace-nowrap">
        {number}
      </span>
      {isMain ? (
        <span className="sr-only">본선</span>
      ) : (
        <span className={solid ? "sr-only" : "text-micro leading-none"}>분선</span>
      )}
    </span>
  );
}

/** 정류장 배지. RouteBadge와 같은 크기라 한 목록에 섞여도 이름이 같은 자리에서 시작한다. */
export function StationBadge() {
  return (
    <span className="min-w-14 h-9 rounded-tile bg-canvas flex items-center justify-center shrink-0">
      <MapPin className="w-5 h-5 text-muted" aria-hidden="true" />
      <span className="sr-only">정류장</span>
    </span>
  );
}

/**
 * 화면 위쪽 뒤로 가기(알림 화면, 정류장 상세, 노선 상세).
 *
 * 홈 헤더의 원형 버튼(DESIGN.md 7-2)과 같은 모양이다 — 보이는 원 40px, 흰 면 +
 * 1px line, 아이콘 20px ink. 투명한 ::before로 사방 2px씩 넓혀 누르는 영역은
 * 44px. 예전에는 화면마다 테두리 없는 작은 화살표(누르는 영역을 따로 넓힘)를
 * 썼는데, 3단계 알림 화면에서 원형으로 정했고 4단계에서 세 화면을 맞췄다.
 */
export function BackButton({ onClick }: { onClick: () => void }) {
  return (
    /* 상단 메뉴가 접히면 함께 작아진다(AppHeader). */
    <div className="app-header-icon shrink-0">
      <button
        type="button"
        onClick={onClick}
        aria-label="뒤로 가기"
        className="relative w-10 h-10 shrink-0 rounded-full bg-surface border border-line flex items-center justify-center text-ink active:bg-canvas before:content-[''] before:absolute before:-inset-0.5 select-none touch-manipulation press"
      >
        <ArrowLeft className="w-5 h-5" aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * 두 칸 전환(노선/정류장, 실시간 도착/전체 경유노선)의 선택된 흰 알약. 고른 칸으로 미끄러진다.
 * 부모 틀은 relative + p-1이고, 두 버튼은 같은 폭(flex-1)이어야 한다.
 */
export function SegmentPill({ second }: { second: boolean }) {
  return <span aria-hidden="true" className="segment-pill" data-second={second || undefined} />;
}
