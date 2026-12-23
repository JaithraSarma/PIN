import { fileURLToPath } from 'node:url'
import {
  type BrowserContext,
  test as base,
  chromium,
  expect,
  type Page,
  type Worker,
} from '@playwright/test'
import { TestSite } from './server.ts'

const extensionPath = fileURLToPath(
  new URL('../apps/extension/.output/chrome-mv3-e2e', import.meta.url),
)

const isOnboarding = (page: Page) => page.url().endsWith('/onboarding.html')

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
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
    // Installing opens onboarding. Closed here, or it would take the focus from the test's own page.
    await expect.poll(() => context.pages().some(isOnboarding)).toBe(true)
    await context.pages().find(isOnboarding)?.close()
    await use(worker)
  },
  popupUrl: async ({ background }, use) => {
    await use(new URL('/popup.html', background.url()).href)
  },
})

export { expect }
