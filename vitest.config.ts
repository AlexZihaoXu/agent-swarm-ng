import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Many tests start a whole app with its database: seconds each on a busy machine, where 5 s (the default) is tight.
    testTimeout: 20_000,
    include: ['backend/src/**/*.test.ts', 'frontend/src/**/*.test.ts', 'computer-controller/src/**/*.test.ts'],
    setupFiles: ['backend/src/test-setup.ts'],
  },
});
