import type { BrowserContext, Page, Worker } from '@playwright/test'
import { hashUrl } from '../packages/core/src/db.ts'
import { expect, findWorker, test } from './fixtures.ts'
import { everything, openPin, pinPage, type Row, rows, send } from './pin.ts'

const LAMP = 'http://shop.example/lamp'
const CHAIR = 'http://shop.example/chair'

interface ChromeApi {
  runtime: { getManifest(): object }
  alarms: { getAll(): Promise<{ name: string }[]>; onAlarm: { dispatch(alarm: object): void } }
  notifications: {
    getAll(): Promise<object>
    clear(id: string): Promise<boolean>
    create(id: string, options: object): Promise<string>
    onClicked: { dispatch(id: string): void }
  }
  scripting: { getRegisteredContentScripts(): Promise<object[]> }
}
declare const chrome: ChromeApi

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

test('a watch pings once, even when the worker is stopped before it can', async ({
  context,
  background,
  popupUrl,
  site,
}) => {
  const pin = await openPin(context, popupUrl)
  const pinId = await pinPage(context, pin, LAMP)
  const request = { pinId, kind: 'price' as const, dropPercent: null }
  expect(await send(pin, 'request-watch', request)).toEqual({ ok: true })
  site.prices['/lamp'] = 60
  await makeChecksDue(pin)

  // The worker is stopped after the watch is marked and before the notification is shown.
  await background.evaluate(() => {
    chrome.notifications.create = () => new Promise(() => {})
  })
  await ringHourly(background)
  const state = async () => ((await rows(pin, 'pins'))[0]?.watch as Row | null)?.state
  await expect.poll(state).toBe('fired')
  await restartWorker(context, pin)
  site.prices['/lamp'] = 30
  await ringHourly(background)
  await background.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1500)))
  expect(await notifications(background)).toEqual([])

  // Armed again by the user, so it may ping once more.
  expect(await send(pin, 'request-watch', request)).toEqual({ ok: true })
  site.prices['/lamp'] = 15
  await makeChecksDue(pin)
  await ringHourly(background)
  await expect.poll(() => notifications(background)).toEqual([`watch:${pinId}`])

  const opened = context.waitForEvent('page')
  await background.evaluate((id) => chrome.notifications.onClicked.dispatch(id), `watch:${pinId}`)
  const page = await opened
  expect(new URL(page.url()).hash).toBe(`#pin=${pinId}`)
  expect((await rows(pin, 'pins'))[0]?.watch).toMatchObject({ change: 'EUR 30.00 to EUR 15.00' })
})

test('a watch that pinged stays silent, through more drops and a restart of the browser', async ({
  launch,
  site,
}, testInfo) => {
  test.slow() // two browsers, one after the other
  const profile = testInfo.outputPath('profile')
  const before = await launch(profile)
  const worker = await findWorker(before)
  const popupUrl = new URL('/popup.html', worker.url()).href
  const pin = await openPin(before, popupUrl)
  const lamp = await pinPage(before, pin, LAMP)
  const chair = await pinPage(before, pin, CHAIR)
  for (const pinId of [lamp, chair]) {
    const request = { pinId, kind: 'price' as const, dropPercent: null }
    expect(await send(pin, 'request-watch', request)).toEqual({ ok: true })
  }

  site.prices['/lamp'] = 60
  await makeChecksDue(pin)
  await ringHourly(worker)
  await expect.poll(() => notifications(worker)).toEqual([`watch:${lamp}`])
  // Dismissed, so that a second one could not hide behind it.
  await worker.evaluate((id) => chrome.notifications.clear(id), `watch:${lamp}`)

  // The chair is checked in the same run, which proves that the run took place.
  const checksOfChair = () => site.visits['/chair'] ?? 0
  const seen = checksOfChair()
  site.prices['/lamp'] = 30
  await makeChecksDue(pin)
  await ringHourly(worker)
  await expect.poll(checksOfChair).toBeGreaterThan(seen)
  await expect.poll(() => notifications(worker)).toEqual([])
  await makeChecksDue(pin)
  await before.close()

  const after = await launch(profile)
  const restarted = await findWorker(after)
  const samePin = await openPin(after, popupUrl)
  site.prices['/lamp'] = 15
  site.prices['/chair'] = 40
  await makeChecksDue(samePin)
  await ringHourly(restarted)
  await expect.poll(() => notifications(restarted)).toEqual([`watch:${chair}`])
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

test('deletes everything', async ({ context, background, popupUrl }) => {
  const pin = await openPin(context, popupUrl)
  const pinId = await pinPage(context, pin, LAMP)
  await send(pin, 'request-watch', { pinId, kind: 'price', dropPercent: null })
  await send(pin, 'set-blocked-sites', { sites: ['blocked.example'] })
  await send(pin, 'set-capture', { on: true })
  const deleted = await pinPage(context, pin, CHAIR)
  await send(pin, 'delete-pin', { pinId: deleted })
  const glass = await openPin(context, 'http://glass.example/article')
  await expect.poll(async () => (await rows(pin, 'visits')).length).toBeGreaterThan(0)
  await glass.close()
  const full = await everything(pin)
  for (const table of ['pins', 'outbox', 'checks', 'tombstones', 'visits', 'settings']) {
    expect(full[table], table).not.toEqual([])
  }

  const settings = await openPin(context, new URL('/options.html', popupUrl).href)
  await settings.getByRole('button', { name: 'Delete everything' }).click()
  await settings.getByRole('button', { name: 'Only on this device' }).click()
  await expect(settings.getByText('Everything is deleted.')).toBeVisible()
  const left = Object.entries(await everything(pin)).filter(([, table]) => table.length > 0)
  expect(left).toEqual([])
  const scripts = () => background.evaluate(() => chrome.scripting.getRegisteredContentScripts())
  expect(await scripts()).toEqual([])
  await pin.reload()
  await expect(pin.getByRole('listitem')).toHaveCount(0)
})
