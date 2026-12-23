import type { Page, Worker } from '@playwright/test'
import { expect, test } from './fixtures.ts'

const url = 'https://glass.test/article'
const paragraph = '<p>Glass is an amorphous solid, and its atoms never form a crystal lattice.</p>'

interface ChromeApi {
  tabs: { query(q: object): Promise<{ id: number }[]> }
  contextMenus: { onClicked: { dispatch(info: object, tab: object): void } }
  action: { getBadgeText(q: object): Promise<string>; getTitle(q: object): Promise<string> }
}
declare const chrome: ChromeApi

// The native context menu is out of Playwright's reach, so its event is raised by hand.
function clickMenu(background: Worker, info: { menuItemId: string; selectionText?: string }) {
  return background.evaluate(async (clicked) => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
    if (!tab) throw new Error('No active tab')
    chrome.contextMenus.onClicked.dispatch(clicked, tab)
    return tab.id
  }, info)
}

function badge(background: Worker, tabId: number) {
  return background.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId)
}

async function openArticle(page: Page) {
  await page.route('https://glass.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<title>How glass works</title><nav>Subscribe</nav><article>${paragraph.repeat(12)}</article>`,
    }),
  )
  await page.goto(url)
  await page.bringToFront()
}

test('pins a page once and finds it by its text', async ({ context, background, popupUrl }) => {
  const page = await context.newPage()
  await openArticle(page)
  for (let i = 0; i < 2; i++) {
    const tabId = await clickMenu(background, { menuItemId: 'pin-page' })
    await expect.poll(() => badge(background, tabId)).toBe('OK')
    await page.reload()
    await expect.poll(() => badge(background, tabId)).toBe('')
  }

  const popup = await context.newPage()
  await popup.goto(popupUrl)
  const pins = popup.getByRole('listitem')
  await expect(pins).toHaveCount(1)

  await popup.getByRole('searchbox').fill('AMORPHOUS')
  await expect(pins).toHaveCount(1)
  await popup.getByRole('searchbox').fill('subscribe')
  await expect(popup.getByText('No pins match.')).toBeVisible()

  await popup.getByRole('searchbox').fill('')
  await expect(popup.getByRole('link', { name: 'How glass works' })).toHaveAttribute('href', url)
})

test('pins a selection', async ({ context, background, popupUrl }) => {
  const page = await context.newPage()
  await openArticle(page)
  await page.locator('nav').selectText()
  const tabId = await clickMenu(background, {
    menuItemId: 'pin-selection',
    selectionText: 'Subscribe',
  })
  await expect.poll(() => badge(background, tabId)).toBe('OK')

  const popup = await context.newPage()
  await popup.goto(popupUrl)
  // The navigation is not part of the article text, so only the stored selection can match.
  await popup.getByRole('searchbox').fill('subscribe')
  await expect(popup.getByRole('listitem')).toHaveCount(1)
})

test('the popup button pins the tab behind it', async ({ context, popupUrl }) => {
  const page = await context.newPage()
  await openArticle(page)
  const popup = await context.newPage()
  await popup.goto(popupUrl)
  await page.bringToFront()
  await popup.getByRole('button', { name: 'Pin this page' }).dispatchEvent('click')
  await expect(popup.getByRole('status')).toHaveText('Pinned.')
  await expect(popup.getByRole('listitem')).toHaveCount(1)
})

test('says why a browser page cannot be pinned', async ({ context, background }) => {
  const page = await context.newPage()
  await page.goto('chrome://version')
  await page.bringToFront()
  const tabId = await clickMenu(background, { menuItemId: 'pin-page' })
  await expect.poll(() => badge(background, tabId)).toBe('!')
  const title = await background.evaluate((id) => chrome.action.getTitle({ tabId: id }), tabId)
  expect(title).toBe('The browser does not let extensions read this page.')
})
