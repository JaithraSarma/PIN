import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { PINS, startExtension } from './extension.ts'
import { expect, openPins, test } from './fixtures.ts'

const SIZES = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } }

// Each test opens and checks seven pages.
test.setTimeout(120_000)

async function check(page: Page) {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  const overflow = () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  expect(await page.evaluate(overflow)).toBe(0)
}

for (const [name, viewport] of Object.entries(SIZES)) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`no page has accessibility violations: ${name}, ${colorScheme}`, async ({
      page,
      email,
    }) => {
      await page.setViewportSize(viewport)
      await page.emulateMedia({ colorScheme })
      await page.goto('/')
      await expect(page.getByLabel('Email address')).toBeVisible()
      await check(page)

      const { cloud } = await startExtension(email)
      const shared = await cloud.share(PINS[0]?.id ?? '')
      if (!shared.ok) throw new Error(shared.reason)
      await openPins(page, email)
      await check(page)
      await page.getByRole('button', { name: /^Details of Arc lamp/ }).click()
      await check(page)
      await page.goto('/settings')
      await expect(page.getByText(/^On\./)).toBeVisible()
      await check(page)
      for (const address of ['/privacy', shared.url, '/s/none']) {
        await page.goto(address)
        await check(page)
      }
    })
  }
}
