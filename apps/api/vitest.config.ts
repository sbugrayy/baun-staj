import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Entegrasyon testleri aynı test veritabanını kullanır.
    fileParallelism: false,
    testTimeout: 20000,
  },
});
