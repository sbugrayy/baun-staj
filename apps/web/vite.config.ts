import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Her derlemenin kimliği: açık kalan eski sekme yeni sürümü fark edip kendini yeniler (src/version.ts). */
const BUILD_ID = process.env.BUILD_ID ?? new Date().toISOString();

function versionFile(): Plugin {
  return {
    name: 'surum-dosyasi',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) });
    },
  };
}

export default defineConfig({
  plugins: [react(), versionFile()],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  server: {
    port: 5173,
    // API_URL: tam akış testi (pnpm e2e:akis) kendi API'sini başka portta açar
    // xfwd + changeOrigin: false: API, Origin denetimi için tarayıcının gördüğü adresi bilmeli
    proxy: { '/api': { target: process.env.API_URL ?? 'http://localhost:3000', changeOrigin: false, xfwd: true } },
  },
});
