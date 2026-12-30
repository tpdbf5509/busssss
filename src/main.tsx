import './styles/layers.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import App from './App.tsx';
import { AppCrashScreen, ErrorBoundary } from '@/components/ErrorBoundary';
import { AstryxRoot } from '@/components/AstryxRoot';
import './index.css';
import { applyAppearance, loadSettings, watchSystemTheme } from '@/lib/appSettings';

// iOS 홈 화면 앱이면 html에 ios-standalone을 붙인다. index.css의 하단 탭
// 여백(pb-nav-safe, pb-nav-clear)이 이걸 보고 홈 화면 앱 값을 쓴다.
// display-mode 미디어 쿼리만으로는 실기기에서 홈 화면 앱인데도 브라우저 값(8px)이
// 잡힌 적이 있다(4단계 캡처). navigator.standalone은 iOS 홈 화면 앱에서만 true다.
// 첫 화면을 그리기 전에 붙여 탭이 자리를 옮기며 깜빡이지 않게 한다. 홈 화면 앱은 index.html의
// 스크립트가 더 일찍 붙인다(화면 맨 아래 흰 띠를 없애는 100vh가 처음 그릴 때부터 필요하다).
// 휴대폰 앱(Capacitor)도 브라우저 툴바 없이 화면 끝까지 그려 같은 여백이 필요한데,
// 그 안에서는 navigator.standalone이 켜지지 않아 따로 가린다.
if (
  (window.navigator as Navigator & { standalone?: boolean }).standalone === true ||
  Capacitor.getPlatform() === 'ios'
) {
  document.documentElement.classList.add('ios-standalone');
}

// 화면 모드(다크)·큰 글씨·색약 모드를 첫 화면을 그리기 전에 붙인다. 예전에는 마이 화면에
// 들어가야 붙어서, 앱을 열면 한동안 보통 글씨로 보였다(lib/appSettings 참고). 다크는
// index.html의 작은 스크립트가 더 일찍 한 번 붙여 첫 화면이 번쩍이지 않게 한다.
applyAppearance(loadSettings());

// 기기 설정 따르기를 골랐다면 앱을 연 채 기기 화면 모드가 바뀌어도 따라간다. 앱이 도는 동안
// 계속 필요한 구독이라 끊지 않는다.
watchSystemTheme(() => {
  const s = loadSettings();
  if (s.themeMode === 'system') applyAppearance(s);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fallback={(error) => <AppCrashScreen error={error} />}>
      <AstryxRoot>
        <App />
      </AstryxRoot>
    </ErrorBoundary>
  </StrictMode>
);

// 개발 서버(HMR)와 충돌하지 않도록 프로덕션 빌드에서만 등록합니다.
// 휴대폰 앱(Capacitor) 안에서는 화면 파일이 이미 앱에 들어 있어 서비스워커가 필요 없고,
// 오래된 파일을 붙잡을 위험만 있어 등록하지 않는다.
if (import.meta.env.PROD && !Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}