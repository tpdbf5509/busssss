import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

// https://vitejs.dev/config/
// 기본은 도메인 맨 위(/)입니다(Vercel, 아이폰 앱). GitHub Pages는 저장소 이름 아래
// (https://<아이디>.github.io/busssss/)에 열리므로 배포 워크플로가 VITE_BASE=/busssss/ 를 넣습니다.
const base = process.env.VITE_BASE || '/';

export default defineConfig({
  base,
  plugins: [react()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
