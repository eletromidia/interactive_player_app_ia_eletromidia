import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      // PoC: consome o pacote direto do repositorio local (sem reinstalar/publish).
      '@eletromidia/player-interativo-analytics/browser': fileURLToPath(
        new URL('../../eletromidia-player-interativo-analytics/src/browser/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts'
  }
});
