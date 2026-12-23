import { vi } from 'vitest'

// Both libraries give up on something awaited after one second, which a busy machine can exceed.
const PATIENCE_MS = 20_000

const { waitFor } = vi
vi.waitFor = (callback, options = PATIENCE_MS) => waitFor(callback, options)

if (typeof document !== 'undefined') {
  const { configure } = await import('@testing-library/react')
  configure({ asyncUtilTimeout: PATIENCE_MS })
}
