import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'packages',
          environment: 'node',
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
