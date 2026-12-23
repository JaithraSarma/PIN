import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
  /** An empty folder for a profile. Its path is short, or Chromium cannot store data on Windows. */
  profile: string
  /** Starts Chromium with the extension. A folder that was used before is a restart. */
  launch: (profile?: string) => Promise<BrowserContext>
  context: BrowserContext
  background: Worker
  popupUrl: string
}

export async function findWorker(context: BrowserContext): Promise<Worker> {
  return context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
}

/** Installing opens onboarding. Closed here, or it would take the focus from the test's own page. */
export async function closeOnboarding(context: BrowserContext): Promise<void> {
  await expect.poll(() => context.pages().some(isOnboarding)).toBe(true)
  await context.pages().find(isOnboarding)?.close()
}

/** A fresh Chromium profile with the extension loaded. */
export const test = base.extend<Fixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured first argument.
  site: async ({}, use) => {
    const site = new TestSite()
    await site.start()
    await use(site)
    site.stop()
  },
  // biome-ignore lint/correctness/noEmptyPattern: as above.
  profile: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), 'pin-'))
    await use(folder)
    await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  },
  launch: async ({ site }, use) => {
    const contexts: BrowserContext[] = []
    await use(async (profile = '') => {
      const context = await chromium.launchPersistentContext(profile, {
        channel: 'chromium',
        args: [
          `--disable-extensions-except=${extensionPath}`,
          `--load-extension=${extensionPath}`,
          `--host-resolver-rules=MAP *.example 127.0.0.1:${site.port}, MAP huggingface.co 127.0.0.1:1`,
        ],
      })
      contexts.push(context)
      return context
    })
    for (const context of contexts) await context.close()
  },
  context: async ({ launch }, use) => use(await launch()),
  background: async ({ context }, use) => {
    const worker = await findWorker(context)
    await closeOnboarding(context)
    await use(worker)
  },
  popupUrl: async ({ background }, use) => {
    await use(new URL('/popup.html', background.url()).href)
  },
})

export { expect }
