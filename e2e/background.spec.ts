import type { BrowserContext, Page, Worker } from '@playwright/test'
import type { UiMessages } from '../apps/extension/utils/messages.ts'
import { hashUrl } from '../packages/core/src/db.ts'
import { expect, test } from './fixtures.ts'

interface ChromeApi {
  runtime: { sendMessage(message: object): Promise<unknown>; getManifest(): object }
  tabs: { query(filter: object): Promise<{ id: number }[]> }
  alarms: { getAll(): Promise<{ name: string }[]>; onAlarm: { dispatch(alarm: object): void } }
  notifications: {
    getAll(): Promise<object>
    create(id: string, options: object): Promise<string>
    onClicked: { dispatch(id: string): void }
  }
}
declare const chrome: ChromeApi

/** One of Pin's own pages, which is where actions come from. */
async function openPin(context: BrowserContext, popupUrl: string): Promise<Page> {
  const page = await context.newPage()
  await page.goto(popupUrl)
  return page
}

function send<K extends keyof UiMessages>(
  pin: Page,
  type: K,
  request: UiMessages[K]['request'],
): Promise<UiMessages[K]['reply']> {
  const message: object = { ...request, type }
  return pin.evaluate((m) => chrome.runtime.sendMessage(m), message) as Promise<
    UiMessages[K]['reply']
  >
}

type Row = Record<string, unknown>

/** Reads a whole table the way any page of the extension could. */
function rows(pin: Page, table: string): Promise<Row[]> {
  return pin.evaluate(
    (name) =>
      new Promise<Row[]>((resolve, reject) => {
        const open = indexedDB.open('pin')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const all = open.result.transaction(name).objectStore(name).getAll()
          all.onsuccess = () => {
            open.result.close()
            resolve(all.result)
          }
        }
      }),
    table,
  )
}

function makeChecksDue(pin: Page): Promise<void> {
  return pin.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open('pin')
        open.onsuccess = () => {
          const transaction = open.result.transaction('checks', 'readwrite')
          const cursor = transaction.objectStore('checks').openCursor()
          cursor.onsuccess = () => {
            if (!cursor.result) return
            cursor.result.update({ ...cursor.result.value, nextCheckAt: 0 })
            cursor.result.continue()
          }
          transaction.oncomplete = () => {
            open.result.close()
            resolve()
          }
        }
      }),
  )
}

const ringHourly = (worker: Worker) =>
  worker.evaluate(() => chrome.alarms.onAlarm.dispatch({ name: 'hourly' }))
const notifications = (worker: Worker) =>
  worker.evaluate(async () => Object.keys(await chrome.notifications.getAll()))

/** Stops the service worker as Chrome does, then wakes it with a message. */
async function restartWorker(context: BrowserContext, pin: Page): Promise<void> {
  const session = await context.newCDPSession(pin)
  const stopped = new Promise<void>((resolve) => {
    session.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      if (versions.some((version) => version.runningStatus === 'stopped')) resolve()
    })
  })
  await session.send('ServiceWorker.enable')
  await session.send('ServiceWorker.stopAllWorkers')
  await stopped
  await send(pin, 'cancel-watch', { pinId: 'none' })
}

async function pinLamp(context: BrowserContext, pin: Page): Promise<string> {
  const tab = await context.newPage()
  await tab.goto('http://shop.example/lamp')
  const tabId = await pin.evaluate(
    async () => (await chrome.tabs.query({ url: 'http://shop.example/*' }))[0]?.id ?? -1,
  )
  expect(await send(pin, 'pin-tab', { tabId })).toEqual({ ok: true })
  await tab.close()
  const [saved] = await rows(pin, 'pins')
  return String(saved?.id)
}

test('a watch pings once, even when the worker is stopped before it can', async ({
  context,
  background,
  popupUrl,
  site,
}) => {
  const pin = await openPin(context, popupUrl)
  const pinId = await pinLamp(context, pin)
  const request = { pinId, kind: 'price' as const, dropPercent: null }
  expect(await send(pin, 'request-watch', request)).toEqual({ ok: true })
  site.price = 60
  await makeChecksDue(pin)

  // The worker is stopped after the watch is marked and before the notification is shown.
  await background.evaluate(() => {
    chrome.notifications.create = () => new Promise(() => {})
  })
  await ringHourly(background)
  const state = async () => ((await rows(pin, 'pins'))[0]?.watch as Row | null)?.state
  await expect.poll(state).toBe('fired')
  await restartWorker(context, pin)
  site.price = 30
  await ringHourly(background)
  await background.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1500)))
  expect(await notifications(background)).toEqual([])

  // Armed again by the user, so it may ping once more.
  expect(await send(pin, 'request-watch', request)).toEqual({ ok: true })
  site.price = 15
  await makeChecksDue(pin)
  await ringHourly(background)
  await expect.poll(() => notifications(background)).toEqual([`watch:${pinId}`])

  const opened = context.waitForEvent('page')
  await background.evaluate((id) => chrome.notifications.onClicked.dispatch(id), `watch:${pinId}`)
  const page = await opened
  expect(new URL(page.url()).hash).toBe(`#pin=${pinId}`)
  expect((await rows(pin, 'pins'))[0]?.watch).toMatchObject({ change: 'EUR 30.00 to EUR 15.00' })
})

test('captures what was read, and nothing private', async ({ context, popupUrl }) => {
  test.setTimeout(90_000)
  const pin = await openPin(context, popupUrl)
  await send(pin, 'set-capture', { on: true })
  await send(pin, 'set-blocked-sites', { sites: ['blocked.example'] })

  const addresses = [
    'http://glass.example/article',
    'http://glass.example/hidden-password',
    'http://glass.example/with-password',
    'http://glass.example/login',
    'http://secure.bank.example/article',
    'http://www.blocked.example/article',
  ]
  const tabs: Page[] = []
  for (const address of addresses) {
    const tab = await context.newPage()
    await tab.goto(address)
    tabs.push(tab)
  }
  // Someone reads to the end and copies a sentence. Playwright keeps every tab focused and visible.
  for (const tab of tabs) {
    await tab.mouse.move(50, 50)
    await tab.evaluate(() => scrollTo(0, document.body.scrollHeight))
    await tab.locator('article p').last().click({ clickCount: 3 })
    await tab.keyboard.press('ControlOrMeta+c')
  }
  // Someone only looks at this one, and it does the rest itself.
  const scripted = await context.newPage()
  await scripted.goto('http://glass.example/scripted')
  await scripted.mouse.move(50, 50)
  await pin.waitForTimeout(40_000)
  // A single-page app changes the address without loading anything.
  await tabs[0]?.evaluate(() => history.pushState(null, '', '/login'))
  for (const tab of [scripted, ...tabs.slice(1)]) await tab.goto('about:blank')

  await expect.poll(async () => (await rows(pin, 'captureLog')).length).toBe(3)
  const urls = async () => (await rows(pin, 'pins')).map((row) => row.url).sort()
  await expect
    .poll(urls)
    .toEqual(['http://glass.example/article', 'http://glass.example/hidden-password'])
  expect(await rows(pin, 'pins')).toMatchObject([{ source: 'auto' }, { source: 'auto' }])
  // Private pages leave no trace, not even a hashed visit.
  const seen = ['article', 'hidden-password', 'scripted']
  const hashes = await Promise.all(seen.map((path) => hashUrl(`http://glass.example/${path}`)))
  const visits = async () => (await rows(pin, 'visits')).map((row) => row.urlHash).sort()
  expect(await visits()).toEqual(hashes.sort())

  await send(pin, 'set-capture', { on: false })
  await tabs[1]?.goto('http://glass.example/another')
  await tabs[1]?.waitForTimeout(2_000)
  expect(await visits()).toEqual(hashes)
})

test('stays out of private windows and keeps its alarms', async ({ background }) => {
  const manifest = await background.evaluate(() => chrome.runtime.getManifest())
  expect(manifest).toMatchObject({
    incognito: 'not_allowed',
    minimum_chrome_version: '126',
    permissions: [
      'activeTab',
      'alarms',
      'contextMenus',
      'notifications',
      'scripting',
      'unlimitedStorage',
    ],
  })
  const alarms = () =>
    background.evaluate(async () => (await chrome.alarms.getAll()).map(({ name }) => name).sort())
  await expect.poll(alarms).toEqual(['hourly', 'sync'])
})

test('deletes everything', async ({ context, popupUrl }) => {
  const pin = await openPin(context, popupUrl)
  await pinLamp(context, pin)
  expect(await send(pin, 'delete-everything', { cloud: true })).toEqual({ ok: true })
  for (const table of ['pins', 'outbox', 'checks', 'tombstones', 'visits', 'captureLog']) {
    expect(await rows(pin, table)).toEqual([])
  }
})
