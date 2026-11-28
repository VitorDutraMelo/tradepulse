import { defineConfig } from 'vitest/config';

// Tests only. The integration test loads the real backend sources from
// ../backend, so the Vite file-system guard must allow the repository root.
export default defineConfig({
  server: { fs: { allow: ['..'] } },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.ts'],
    server: { deps: { external: [/backend\/node_modules/] } },
  },
});
