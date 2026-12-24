import { startTransition, useState } from "react";
import { Bus, Home, Navigation, User } from "lucide-react";

export type TabId = "home" | "bus" | "route" | "alert" | "my";

/* 하단 탭은 4개다(DESIGN.md 7-9). 알림은 탭에서 빼고 홈 헤더의 벨로
   옮겼다. 알림 화면 자체는 그대로라 TabId에는 "alert"가 남는다. 예전에는
   벨과 홈 빠른 실행 "하차 알림"으로 들어갔고, 빠른 실행을 지운 뒤로는 벨로만
   들어간다. 나올 때는 화면 위쪽 뒤로 가기를 쓴다. */
const tabs = [
  { id: "home" as const, label: "홈", icon: Home },
  { id: "bus" as const, label: "버스", icon: Bus },
  { id: "route" as const, label: "길찾기", icon: Navigation },
  { id: "my" as const, label: "마이", icon: User },
];

/**
 * 떠 있는 하단 탭 (DESIGN.md 7-9).
 *
 * 예전에는 화면 맨 아래에 붙은 흰 띠였고, 스크롤 영역 "아래"에 자기 자리를
 * 차지했다. 이제 화면 위에 떠 있는 카드라 스크롤 내용이 그 아래로 지나간다.
 * 탭이 덮는 높이만큼은 App의 스크롤 영역이 비워 둔다(index.css pb-nav-clear) —
 * 그래야 어느 화면이든 마지막 항목이 탭에 가려지지 않는다.
 */
export function BottomNav({
  active,
  onChange,
}: {
  active: TabId;
  onChange: (id: TabId) => void;
}) {
  /* 누른 탭은 새 화면을 다 그릴 때까지 기다리지 않고 바로 켠다. 화면 그리기는 급하지 않은
     일(startTransition)로 넘겨, 버튼이 먼저 반응하고 그리는 중에도 다른 탭을 누를 수 있다. */
  const [shown, setShown] = useState(active);
  const [lastActive, setLastActive] = useState(active);
  if (lastActive !== active) {
    // 탭이 아닌 길(홈의 검색 버튼, 알림의 뒤로 가기)로 바뀐 경우도 따라간다.
    setLastActive(active);
    setShown(active);
  }

  return (
    // 하단 안전영역은 pb-nav-safe(index.css)가 담당한다. env()를 쓰지 않는
    // 이유는 그쪽 주석 참고 — iOS standalone PWA에서 값이 부풀어 오른다.
    // 탭 아래로 8px을 더 띄워 떠 있는 카드로 보이게 한다(7-9: pb-nav-safe + 8px).
    // 이 틈은 홈 인디케이터와의 거리라 큰 글씨에서도 늘리지 않는다(px).
    // 탭 높이는 아이콘 알약(rem)이 들어 있어 큰 글씨를 따라가도록 rem(4rem)으로 둔다.
    // 바깥 상자는 좌우 12px 여백까지 덮으므로, 그 여백을 눌러도 아래 내용이
    // 눌리도록 바깥은 터치를 통과시키고 탭 카드만 받는다.
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-40 px-3 pb-nav-safe">
      <nav
        aria-label="주 메뉴"
        className="pointer-events-auto mb-[8px] h-16 grid grid-cols-4 bg-surface border border-line rounded-nav shadow-float"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = shown === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setShown(tab.id);
                startTransition(() => onChange(tab.id));
              }}
              aria-current={isActive ? "page" : undefined}
              /* 칸 전체(약 88×64px)가 누르는 영역이다. hover 없이 active만 쓴다.
                 글자 라벨은 화면에서 빼고(아래 sr-only) 아이콘만 보인다. */
              className="flex items-center justify-center select-none touch-manipulation press"
            >
              {/* 활성 탭은 아이콘 뒤에 60×44px 알약을 깐다. 색만으로 구분하지
                  않도록 알약 모양과 aria-current도 함께 쓴다. 아이콘 26px,
                  알약은 rem이라 큰 글씨에서 함께 커진다.
                  비활성 아이콘은 예전에 faint(흰 바탕 2.56:1)였다. 라벨을 뺀 뒤로
                  아이콘만이 탭을 알아보는 단서라 아이콘 기준(3:1)을 넘는 muted
                  (4.76:1)로 올렸다. 활성(brand 알약)과는 알약 모양으로 구분된다. */}
              <span
                className={`w-[3.75rem] h-11 rounded-full flex items-center justify-center transition-colors ${
                  isActive ? "bg-brand-soft text-brand" : "text-muted"
                }`}
              >
                <Icon className="w-[1.625rem] h-[1.625rem]" aria-hidden="true" />
              </span>
              {/* 예전에는 아이콘 아래에 보이는 라벨(홈, 버스, 길찾기, 마이)이
                  있었다. 사용자 결정으로 아이콘만 남겼다. 화면 읽기 프로그램은
                  이 글자로 탭 이름을 읽는다. */}
              <span className="sr-only">{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
