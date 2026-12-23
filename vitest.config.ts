import { defineConfig } from 'vitest/config'

// Only there to end a test that hangs. Starting Postgres or parsing a hostile page can take many
// seconds while other programs keep the machine busy. Tests of speed measure processor time.
const patience = {
  testTimeout: 60_000,
  hookTimeout: 60_000,
  setupFiles: './vitest.setup.ts',
}

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'packages',
          environment: 'node',
          ...patience,
          include: ['{packages,supabase,evals}/**/*.test.{ts,tsx}'],
        },
      },
      'apps/*/vitest.config.ts',
    ],
    coverage: {
      include: ['packages/core/src/**/*.ts'],
      thresholds: {
        'packages/core/src/{privacy,sync}/**/*.ts': { 100: true },
      },
    },
  },
})
