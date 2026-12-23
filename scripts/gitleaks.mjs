import { spawnSync } from 'node:child_process'

const { error, status } = spawnSync('gitleaks', ['git', '--staged', '--redact', '--no-banner'], {
  stdio: 'inherit',
})

if (error?.code === 'ENOENT') {
  console.warn('WARNING: gitleaks is not installed, so this commit was NOT scanned for secrets.')
  console.warn('Install it from https://github.com/gitleaks/gitleaks. CI scans every push.')
} else if (error) {
  throw error
} else {
  process.exitCode = status ?? 1
}
