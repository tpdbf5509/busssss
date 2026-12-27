import { Share, PlusSquare, MapPin } from "lucide-react";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import type { Favorite } from "@/types";
import { favoriteTitle } from "@/lib/favoriteDisplay";

/**
 * B4. iOS는 PWA에 네이티브 홈 화면/잠금화면 위젯을 허용하지 않습니다(WidgetKit은
 * 네이티브 앱 확장 전용). 대신 즐겨찾기 하나하나를 개별 딥링크(?favorite=<id>)로
 * "홈 화면에 추가"하면, 앱을 열지 않고 그 정류장 화면으로 한 번에 진입할 수 있습니다.
 * 다만 iOS는 이 과정을 즐겨찾기마다 사용자가 직접 반복해야 해서, 그 안내 흐름입니다.
 */
export function AddShortcutSheet({
  favorite,
  open,
  onClose,
}: {
  favorite: Favorite;
  open: boolean;
  onClose: () => void;
}) {
  // 붙인 이름이 있으면 그 이름으로 말한다(마이 목록과 같게).
  const name = favoriteTitle(favorite);
  const shortcutUrl = (() => {
    const url = new URL(window.location.href);
    url.search = "";
    url.searchParams.set("favorite", favorite.id);
    return url.toString();
  })();

  /* Astryx BottomSheet. 어두운 배경, 아래로 끌어 닫기, 바깥 누르기·ESC 닫기를 맡는다.
     높이는 내용만큼(hug). 위쪽 모서리는 앱의 28px(hero)로 덮어쓴다(Astryx 기본은 20px,
     앱 Tailwind 클래스가 층 밖이라 이긴다). 열고 닫는 움직임도 Astryx가 하고, 시간과
     곡선은 astryxTheme.ts에서 앱 값으로 맞춘다. 닫힘은 onClose로 알린다. */
  return (
    <BottomSheet
      label={`${name} 바로가기 추가`}
      isOpen={open}
      height="hug"
      className="rounded-t-hero"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <div className="pb-2">
        <div className="flex items-center gap-4 mb-4">
          <div className="w-10 h-10 rounded-tile bg-brand-soft flex items-center justify-center shrink-0">
            <MapPin className="w-5 h-5 text-brand" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-title text-ink truncate">{name} 바로가기 추가</h2>
            <p className="text-caption text-muted mt-0">앱을 열지 않고 도착정보를 바로 확인해요</p>
          </div>
        </div>

        <ol className="space-y-2 mb-6">
          <li className="flex items-start gap-4">
            <span className="w-5 h-5 rounded-full bg-brand-soft text-brand text-micro tabular-nums flex items-center justify-center shrink-0 mt-0">
              1
            </span>
            <p className="text-body text-ink">
              아래 버튼을 눌러 이 정류장 화면으로 이동해요
            </p>
          </li>
          <li className="flex items-start gap-4">
            <span className="w-5 h-5 rounded-full bg-brand-soft text-brand text-micro tabular-nums flex items-center justify-center shrink-0 mt-0">
              2
            </span>
            <p className="text-body text-ink flex items-center gap-2 flex-wrap">
              Safari 하단의 <Share className="w-3.5 h-3.5 text-brand" aria-hidden="true" /> 공유 버튼을 눌러요
            </p>
          </li>
          <li className="flex items-start gap-4">
            <span className="w-5 h-5 rounded-full bg-brand-soft text-brand text-micro tabular-nums flex items-center justify-center shrink-0 mt-0">
              3
            </span>
            <p className="text-body text-ink flex items-center gap-2 flex-wrap">
              <PlusSquare className="w-3.5 h-3.5 text-brand" aria-hidden="true" /> "홈 화면에 추가"를 선택하면 완료돼요
            </p>
          </li>
        </ol>

        <p className="text-caption text-muted mb-4">
          즐겨찾기마다 이 과정을 한 번씩 반복하면, 정류장별로 따로 홈 화면 아이콘을 만들 수 있어요.
        </p>

        <button
          type="button"
          onClick={() => window.location.assign(shortcutUrl)}
          className="w-full rounded-full bg-brand-fill py-4 text-body font-semibold text-white press"
        >
          {name} 화면으로 이동
        </button>
        <button
          type="button"
          onClick={onClose}
          /* 글자 버튼. 예전 연회색 글자(흰 면 위 2.6:1)는 읽기 어려워 ink로
             올렸다. 높이 44px 이상(py-2 + 21px). */
          className="press w-full mt-2 py-2 text-body text-ink active:bg-canvas rounded-full"
        >
          나중에 하기
        </button>
      </div>
    </BottomSheet>
  );
}
