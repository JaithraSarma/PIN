// Before anything loads Dexie, which looks for IndexedDB only once.
import 'fake-indexeddb/auto'
import { defineConfig } from '@playwright/test'
import { ANON_KEY, APP, CLOUD, CLOUDLESS_APP } from './e2e/addresses.ts'

const start = (url: string) => `pnpm exec next start --port ${new URL(url).port}`

/** Apart from the extension's tests: its own build, ports and output. Run it with `pnpm e2e:web`. */
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: APP,
    trace: 'retain-on-failure',
    // Tests never reach the network, so the search model cannot be downloaded.
    launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'] },
  },
  webServer: [
    { command: 'node e2e/supabase.ts', url: CLOUD },
    { command: start(APP), url: APP, env: { SUPABASE_URL: CLOUD, SUPABASE_ANON_KEY: ANON_KEY } },
    {
      command: start(CLOUDLESS_APP),
      url: CLOUDLESS_APP,
      env: { SUPABASE_URL: '', SUPABASE_ANON_KEY: '' },
    },
  ],
})
