import { test as base, expect, type Page } from '@playwright/test'
import { CODE } from './addresses.ts'
import { PASSPHRASE } from './extension.ts'

interface Fixtures {
  email: string
  /** Everything the page complained about. A test fails when the policy blocked something. */
  complaints: string[]
}

export const test = base.extend<Fixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured first argument.
  email: async ({}, use) => use(`${crypto.randomUUID()}@example.com`),
  complaints: [
    async ({ context }, use) => {
      const complaints: string[] = []
      context.on('console', (message) => {
        if (/Content.Security.Policy|hydrat/i.test(message.text())) complaints.push(message.text())
      })
      context.on('weberror', (error) => complaints.push(String(error.error())))
      await use(complaints)
      expect(complaints).toEqual([])
    },
    { auto: true },
  ],
})

export { expect }

export async function signIn(page: Page, email: string): Promise<void> {
  await page.getByLabel('Email address').fill(email)
  await page.getByRole('button', { name: 'Send me a code' }).click()
  await page.getByLabel(`Code sent to ${email}`).fill(CODE)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

export async function openPins(page: Page, email: string): Promise<void> {
  await page.goto('/')
  await signIn(page, email)
  await page.getByLabel('Passphrase').fill(PASSPHRASE)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await expect(page.getByRole('list', { name: 'Pins' })).toBeVisible()
}

/** Until then a reload would still need the network. */
export async function waitForServiceWorker(page: Page): Promise<void> {
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
}
