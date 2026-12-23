import { execSync } from 'node:child_process'

export default function buildExtension(): void {
  execSync('pnpm --filter @pin/extension exec wxt build', {
    env: { ...process.env, PIN_E2E: '1' },
    stdio: 'inherit',
  })
}
