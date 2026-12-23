import { execSync } from 'node:child_process'
import { ANON_KEY, CLOUD, WEB } from './addresses.ts'

export default function buildExtension(): void {
  execSync('pnpm --filter @pin/extension exec wxt build', {
    env: {
      ...process.env,
      PIN_E2E: '1',
      WXT_SUPABASE_URL: CLOUD,
      WXT_SUPABASE_ANON_KEY: ANON_KEY,
      WXT_WEB_URL: WEB,
    },
    stdio: 'inherit',
  })
}
