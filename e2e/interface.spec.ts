import { AxeBuilder } from '@axe-core/playwright'
import type { BrowserContext } from '@playwright/test'
import { expect, test } from './fixtures.ts'

/** Pins a page of the test site through the popup. */
async function pinArticle(context: BrowserContext, popupUrl: string) {
  const page = await context.newPage()
  await page.goto('http://glass.example/article')
  const popup = await context.newPage()
  await popup.goto(popupUrl)
  await page.bringToFront()
  await popup.getByRole('button', { name: 'Pin this page' }).dispatchEvent('click')
  await expect(popup.getByRole('status')).toHaveText('Pinned.')
  await popup.bringToFront()
  return popup
}

test('search, details and back work with the keyboard alone', async ({ context, popupUrl }) => {
  const popup = await pinArticle(context, popupUrl)
  await popup.reload()
  await expect(popup.getByRole('searchbox')).toBeFocused()
  await popup.keyboard.type('crystal lattice')
  await expect(popup.locator('mark').first()).toHaveText('crystal')

  await popup.keyboard.press('ArrowDown')
  await expect(popup.getByRole('link', { name: 'How glass works' })).toBeFocused()
  await popup.keyboard.press('ArrowRight')
  await expect(popup.getByRole('heading', { level: 1, name: 'How glass works' })).toBeFocused()
  await popup.keyboard.press('Escape')
  await expect(popup.getByRole('link', { name: 'How glass works' })).toBeFocused()
  await expect(popup.getByRole('searchbox')).toHaveValue('crystal lattice')
})

test('no surface has accessibility violations, in light or dark', async ({ context, popupUrl }) => {
  test.slow() // eight scans
  const page = await pinArticle(context, popupUrl)
  const surfaces = [popupUrl, '/options.html', '/onboarding.html']
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const surface of surfaces) {
      await page.goto(new URL(surface, popupUrl).href)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    }
    await page.goto(popupUrl)
    await page.getByRole('button', { name: 'Details of How glass works' }).click()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  }
})

test('says so when the database cannot be opened', async ({ context, popupUrl }) => {
  const page = await context.newPage()
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('Blocked for this test', 'InvalidStateError')
    }
  })
  for (const surface of ['/popup.html', '/options.html', '/onboarding.html']) {
    await page.goto(new URL(surface, popupUrl).href)
    await expect(page.getByRole('heading', { name: 'Pin could not open your pins' })).toBeVisible()
  }
})

test('settings open beside the popup, and going back stays in it', async ({
  context,
  popupUrl,
}) => {
  const popup = await pinArticle(context, popupUrl)
  const opened = context.waitForEvent('page')
  await popup.getByRole('link', { name: 'Settings' }).click()
  const settings = await opened
  await expect(settings.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  expect(popup.url()).toBe(popupUrl)

  const count = context.pages().length
  await popup.getByRole('button', { name: 'Details of How glass works' }).click()
  await popup.getByRole('button', { name: 'All pins' }).click()
  await expect(popup.getByRole('searchbox')).toBeVisible()
  expect(context.pages()).toHaveLength(count)
})

test('the keyboard stays where it was when a setting replaces its button', async ({
  context,
  popupUrl,
}) => {
  const page = await context.newPage()
  await page.goto(new URL('/options.html', popupUrl).href)
  const section = page.getByRole('region', { name: 'Automatic pinning' })
  await section.getByRole('button', { name: 'Turn on' }).press('Enter')
  await expect(section.getByRole('button', { name: 'Turn off' })).toBeVisible()
  await expect(section).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(section.getByRole('button', { name: 'Turn off' })).toBeFocused()
})
