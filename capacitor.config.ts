import type { CapacitorConfig } from '@capacitor/cli';

// 웹 코드(Vite 빌드 결과 dist)를 그대로 휴대폰 앱 안에 넣는 설정이다.
// 서버는 따로 두지 않는다. 노선·도착 정보는 지금처럼 Supabase 프록시를 부른다.
const config: CapacitorConfig = {
  appId: 'kr.busstop.jeonju',
  appName: 'BUS STOP',
  webDir: 'dist',
  // 화면을 그리기 전 바탕. 라이트 canvas(src/index.css)와 같은 값이다.
  backgroundColor: '#F7F8FA',
};

export default config;
