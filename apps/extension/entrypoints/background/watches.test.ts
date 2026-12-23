import 'fake-indexeddb/auto'
import { deletePin, PinDb, savePin, updatePin } from '@pin/core/db'
import { NOTIFICATION_TEXT } from '@pin/core/watch/background'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { getSetting } from '../../utils/settings'
import { never, testPin } from './testing'

const DAY = 24 * 60 * 60 * 1000

let db: PinDb
let watches: typeof import('./watches')
let price: number
let allowed: boolean
let notify: ReturnType<typeof vi.fn>
let open: () => Promise<void>

/** The same database with none of the memory, which is what a stopped worker comes back to. */
async function startWorker() {
  vi.resetModules()
  watches = await import('./watches')
}

beforeEach(async () => {
  fakeBrowser.reset()
  db = new PinDb(crypto.randomUUID())
  price = 120
  allowed = true
  open = async () => {}
  vi.spyOn(browser.permissions, 'contains').mockImplementation(async () => allowed)
  notify = vi.fn(async (id: string) => id)
  vi.spyOn(browser.notifications, 'create').mockImplementation(notify as never)
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      await open()
      const offers = { price, priceCurrency: 'EUR', availability: 'InStock' }
      const data = { '@type': 'Product', name: 'Arc lamp', sku: 'L1', offers }
      return new Response(`<script type="application/ld+json">${JSON.stringify(data)}</script>`, {
        headers: { 'content-type': 'text/html' },
      })
    }),
  )
  await savePin(db, testPin('a'))
  await startWorker()
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await db.delete()
})

const watch = async () => (await db.pins.get('a'))?.watch
const requests = async () => (await getSetting(db, 'watchRequests')) ?? {}

/** Makes the next check due now. */
const makeDue = () => db.checks.toCollection().modify({ nextCheckAt: 0 })

async function arm() {
  expect(await watches.requestWatch(db, 'a', 'price', null)).toEqual({ ok: true })
  expect((await watch())?.state).toBe('armed')
}

describe('arming', () => {
  it('waits for the permission, however the popup ends, and then arms', async () => {
    allowed = false
    expect(await watches.requestWatch(db, 'a', 'price', 10)).toEqual({ ok: true })
    expect(await watch()).toBeNull()
    expect(await requests()).toMatchObject({ a: { kind: 'price', failure: null } })
    await startWorker()
    allowed = true
    await watches.armRequested(db)
    expect(await watch()).toMatchObject({ state: 'armed', dropPercent: 10 })
    expect(await requests()).toEqual({})
  })

  it('forgets a request whose permission never came', async () => {
    allowed = false
    await watches.requestWatch(db, 'a', 'price', null)
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000)
    await watches.armRequested(db)
    expect(await requests()).toEqual({})
  })

  it('arms once when several events ask for it together', async () => {
    const all = [watches.requestWatch(db, 'a', 'price', null), watches.armRequested(db)]
    await Promise.all([...all, watches.armRequested(db), watches.finishWatch(db, 'a')])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(await db.checks.count()).toBe(1)
  })

  it('arms after the worker was stopped while the page was loading', async () => {
    open = () => never
    void watches.requestWatch(db, 'a', 'price', null)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(await browser.alarms.get('arming')).toBeTruthy()
    await startWorker()
    open = async () => {}
    await watches.armRequested(db)
    expect((await watch())?.state).toBe('armed')
  })

  it('does not arm when the user cancelled while the page was loading', async () => {
    open = () => watches.cancelWatch(db, 'a')
    const stored = vi.spyOn(db.checks, 'put')
    await watches.requestWatch(db, 'a', 'price', null)
    expect(await watch()).toBeNull()
    // Not even for a moment: the worker may stop there, and then the watch would stay.
    expect(stored).not.toHaveBeenCalled()
    expect(await db.checks.count()).toBe(0)
    expect(await requests()).toEqual({})
  })

  it('stores the watch and drops the request together, or neither', async () => {
    vi.spyOn(db.checks, 'put').mockImplementationOnce(() => {
      throw new Error('disk')
    })
    await expect(watches.requestWatch(db, 'a', 'price', null)).rejects.toThrow('disk')
    expect(await watch()).toBeNull()
    expect(Object.keys(await requests())).toEqual(['a'])
    await watches.armRequested(db)
    expect((await watch())?.state).toBe('armed')
    expect(await requests()).toEqual({})
  })

  it('does what was asked last when a request is replaced', async () => {
    await updatePin(db, 'a', { eventAt: Date.now() + 9 * DAY })
    let second: Promise<unknown> | undefined
    open = async () => {
      second ??= watches.requestWatch(db, 'a', 'event', null)
      await vi.waitFor(async () => expect((await requests()).a?.kind).toBe('event'))
    }
    await watches.requestWatch(db, 'a', 'price', null)
    await second
    expect((await watch())?.kind).toBe('event')
    expect(await requests()).toEqual({})
  })

  it('keeps the reason of a failure, and the watch from before', async () => {
    await arm()
    const before = await watch()
    price = 0
    const result = await watches.requestWatch(db, 'a', 'price', null)
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('one clear price') })
    expect((await requests()).a?.failure).toContain('one clear price')
    expect(await watch()).toEqual(before)
    await watches.dropRequest(db, 'a')
    expect(await requests()).toEqual({})
    expect(await watch()).toEqual(before)
  })
})

it('keeps the worker awake while a shop is slow', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const awake = vi
    .spyOn(browser.runtime, 'getPlatformInfo')
    .mockImplementation(async () => ({}) as never)
  open = async () => void vi.advanceTimersByTime(20_000)
  await arm()
  expect(awake).toHaveBeenCalledTimes(1)
  await makeDue()
  await watches.checkWatches(db)
  expect(awake).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

describe('one notification', () => {
  it('says nothing about the pin, and comes once', async () => {
    await arm()
    price = 60
    await makeDue()
    await watches.checkWatches(db)
    expect(notify).toHaveBeenCalledExactlyOnceWith('watch:a', {
      type: 'basic',
      iconUrl: expect.stringContaining('icon-128.png'),
      title: 'Pin',
      message: NOTIFICATION_TEXT,
    })
    expect(NOTIFICATION_TEXT).toBe('Something you watched changed.')
    price = 30
    await makeDue()
    await watches.checkWatches(db)
    await startWorker()
    await watches.armRequested(db)
    await watches.checkWatches(db)
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('comes once when the worker is stopped at any point of the check', async () => {
    for (const stage of ['fetching', 'notifying']) {
      notify.mockClear()
      price = 120
      open = async () => {}
      await arm()
      price = 60
      await makeDue()
      if (stage === 'fetching') open = () => never
      else notify.mockReturnValueOnce(never)
      vi.mocked(fetch).mockClear()
      void watches.checkWatches(db)
      await vi.waitFor(() => expect(stage === 'fetching' ? fetch : notify).toHaveBeenCalledTimes(1))
      await startWorker()
      open = async () => {}
      await watches.checkWatches(db)
      await makeDue()
      await watches.checkWatches(db)
      await makeDue()
      await watches.checkWatches(db)
      expect(notify).toHaveBeenCalledTimes(1)
      expect((await watch())?.state).toBe('fired')
    }
  })

  it('may come again only after the user arms the watch again', async () => {
    await arm()
    price = 60
    await makeDue()
    await watches.checkWatches(db)
    await arm()
    price = 30
    await makeDue()
    await watches.checkWatches(db)
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it.each<[string, () => Promise<unknown>]>([
    ['cancelled', () => watches.cancelWatch(db, 'a')],
    ['deleted', () => deletePin(db, 'a')],
  ])('does not come once the watch is %s', async (_, act) => {
    await arm()
    price = 60
    await makeDue()
    open = async () => void (await act())
    await watches.checkWatches(db)
    expect(notify).not.toHaveBeenCalled()
  })

  it('does not use up the check of the day while offline', async () => {
    await arm()
    await makeDue()
    vi.stubGlobal('navigator', { onLine: false })
    await watches.checkWatches(db)
    expect((await db.checks.get('a'))?.nextCheckAt).toBe(0)
  })

  it('comes offline too when an event is near, which needs no page', async () => {
    await updatePin(db, 'a', { eventAt: Date.now() + 9 * DAY })
    await watches.requestWatch(db, 'a', 'event', null)
    vi.stubGlobal('navigator', { onLine: false })
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 8.5 * DAY)
    await watches.checkWatches(db)
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('opens the pin when clicked', async () => {
    const opened = vi.spyOn(browser.tabs, 'create')
    await watches.openFromNotification('watch:a')
    expect(opened).toHaveBeenCalledWith({ url: expect.stringMatching(/popup\.html#pin=a$/) })
    await watches.openFromNotification('something else')
    expect(opened).toHaveBeenCalledTimes(1)
  })
})
