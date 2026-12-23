import { defineConfig } from 'vitest/config'
import { WxtVitest } from 'wxt/testing/vitest-plugin'

export default defineConfig({
  plugins: [WxtVitest({ root: import.meta.dirname })],
  test: {
    name: 'extension',
    // As in the root vitest.config.ts: only there to end a test that hangs.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    setupFiles: '../../vitest.setup.ts',
  },
})
