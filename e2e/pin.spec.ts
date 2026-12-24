import type { Page, Worker } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { openPin, rows, send } from './pin.ts'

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

/** What is marked, read the way the page itself could. */
function marked(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...(CSS.highlights.get('pin-selection') ?? [])].map((range) => String(range)),
  )
}

test('keeps every passage of a page, marks them there, and removes one', async ({
  context,
  background,
  popupUrl,
}) => {
  const page = await context.newPage()
  await page.route('https://glass.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<title>How glass works</title><body style="background: black; color: white">
        <article>${paragraph.repeat(12)}
        <p id="first">Old panes are <em>thicker</em> at the bottom.</p>
        ${paragraph.repeat(60)}
        <h2 id="second">Nobody made them flat</h2><p id="third">They were spun by hand.</p></article>`,
    }),
  )
  await page.goto(url)
  await page.bringToFront()
  const select = (from: string, to: string) =>
    page.evaluate(
      ([start = '', end = '']) => {
        const range = document.createRange()
        range.setStart(document.getElementById(start) as Node, 0)
        range.setEndAfter(document.getElementById(end)?.lastChild as Node)
        getSelection()?.removeAllRanges()
        getSelection()?.addRange(range)
        return String(getSelection())
      },
      [from, to],
    )
  const panes = 'Old panes are thicker at the bottom.'

  // One with the menu, one with the popup.
  const selectionText = await select('first', 'first')
  const tabId = await clickMenu(background, { menuItemId: 'pin-selection', selectionText })
  await expect.poll(() => badge(background, tabId)).toBe('OK')
  await expect.poll(() => marked(page)).toEqual([panes])
  const popup = await context.newPage()
  await popup.goto(popupUrl)
  await page.bringToFront()
  await select('second', 'third')
  await popup.getByRole('button', { name: 'Pin this page' }).dispatchEvent('click')
  await expect(popup.getByRole('status')).toHaveText('Pinned the text you selected.')
  await expect.poll(() => marked(page)).toHaveLength(2)

  // Nothing is marked after a reload until the popup opens, because Pin has no access before.
  await page.reload()
  expect(await marked(page)).toEqual([])
  await popup.reload()
  await expect
    .poll(async () => (await marked(page)).sort())
    .toEqual([expect.stringMatching(/^Nobody made them flat\s*They were spun by hand\.$/), panes])
  const colours = await page.locator('#first').evaluate((element) => {
    const { color, backgroundColor } = getComputedStyle(element, '::highlight(pin-selection)')
    return [color, backgroundColor]
  })
  expect(colours).toEqual(['rgb(26, 26, 26)', 'rgb(255, 226, 122)'])

  await popup.bringToFront()
  await expect(popup.getByRole('listitem')).toHaveCount(1)
  for (const words of ['thicker', 'spun']) {
    await popup.getByRole('searchbox').fill(words)
    await expect(popup.locator('mark').first()).toHaveText(words)
  }
  await popup.getByRole('searchbox').fill('')
  await popup.getByRole('button', { name: 'Details of How glass works' }).click()
  const passages = popup.getByRole('list', { name: 'You selected' }).getByRole('listitem')
  await expect(passages).toHaveCount(2)

  await context.route('https://glass.test/**', async (route) =>
    route.fulfill({ contentType: 'text/html', body: await page.content() }),
  )
  const opened = context.waitForEvent('page')
  await popup.getByRole('link', { name: `Show on page: "${panes}"` }).click()
  const shown = await opened
  await expect.poll(() => shown.evaluate(() => scrollY)).toBeGreaterThan(0)
  await shown.close()

  await popup.getByRole('button', { name: /^Remove "Nobody made/ }).click()
  await expect(passages).toHaveCount(1)
  await expect(passages).toContainText(panes)
  await page.bringToFront()
  await popup.reload()
  await expect.poll(() => marked(page)).toEqual([panes])
})

test('marks a pinned page on a visit only while automatic pinning is on', async ({
  context,
  popupUrl,
}) => {
  const address = 'http://glass.example/article'
  const pin = await openPin(context, popupUrl)
  const page = await context.newPage()
  await page.goto(address)
  await page.locator('p').first().selectText()
  const text = await page.evaluate(() => String(getSelection()))
  await pin.getByRole('button', { name: 'Pin this page' }).dispatchEvent('click')
  await expect(pin.getByRole('status')).toHaveText('Pinned the text you selected.')
  await page.close()

  expect(await send(pin, 'set-capture', { on: true })).toEqual({ ok: true })
  const visit = await context.newPage()
  await visit.goto(address)
  await expect.poll(() => marked(visit)).toEqual([text])
  await visit.goto('http://glass.example/other')
  await expect.poll(async () => (await rows(pin, 'visits')).length).toBe(2)
  expect(await marked(visit)).toEqual([])

  expect(await send(pin, 'set-capture', { on: false })).toEqual({ ok: true })
  await visit.goto(address)
  await visit.waitForTimeout(3000) // the script would have reported after one
  expect(await marked(visit)).toEqual([])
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
