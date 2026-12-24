import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts', 'src/scripts/migrate.ts', 'src/scripts/seed.ts', 'src/scripts/yonetici.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  // Paylaşılan paket TypeScript kaynağı olarak gelir, pakete gömülür.
  noExternal: ['@baun-staj/shared'],
});
