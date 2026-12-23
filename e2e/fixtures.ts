import { fileURLToPath } from 'node:url'
import { type BrowserContext, test as base, chromium, type Worker } from '@playwright/test'
import { TestSite } from './server.ts'

const extensionPath = fileURLToPath(
  new URL('../apps/extension/.output/chrome-mv3-e2e', import.meta.url),
)

interface Fixtures {
  site: TestSite
  context: BrowserContext
  background: Worker
  popupUrl: string
}

/** A fresh Chromium profile with the extension loaded. */
export const test = base.extend<Fixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured first argument.
  site: async ({}, use) => {
    const site = new TestSite()
    await use(site)
    site.stop()
  },
  context: async ({ site }, use) => {
    const port = await site.start()
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        `--host-resolver-rules=MAP *.example 127.0.0.1:${port}, MAP huggingface.co 127.0.0.1:1`,
      ],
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
