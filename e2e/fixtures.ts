import { fileURLToPath } from 'node:url'
import { type BrowserContext, test as base, chromium, type Worker } from '@playwright/test'

const extensionPath = fileURLToPath(
  new URL('../apps/extension/.output/chrome-mv3-e2e', import.meta.url),
)

interface Fixtures {
  context: BrowserContext
  background: Worker
  popupUrl: string
}

/** A fresh Chromium profile with the extension loaded. */
export const test = base.extend<Fixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured first argument.
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    })
    await use(context)
    await context.close()
  },
  background: async ({ context }, use) => {
    await use(context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker')))
  },
  popupUrl: async ({ background }, use) => {
    await use(new URL('/popup.html', background.url()).href)
  },
})

export { expect } from '@playwright/test'
