import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cpuTime } from '../../../testing/cpu-time.ts'
import { deletePin, PinDb, savePin, updatePin } from '../../db.ts'
import type { Pin, Product } from '../../types.ts'
import { parsePage } from './fetch-page.ts'
import { armWatch, type FetchPage, fetchPage as realFetchPage, runDueWatches } from './index.ts'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const now = Date.UTC(2027, 0, 10)
const lamp: Product = {
  name: 'Arc lamp',
  priceMinor: 12000,
  currency: 'EUR',
  inStock: true,
  sku: 'L1',
}

let db: PinDb

beforeEach(() => {
  db = new PinDb(crypto.randomUUID())
  vi.spyOn(console, 'warn').mockReturnValue()
})

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await db.delete()
})

function page(html: string): FetchPage {
  return vi.fn(async (url: string) => ({ url, html }))
}

function shop(price: number, availability = 'InStock', sku = 'L1'): FetchPage {
  const data = {
    '@type': 'Product',
    name: 'Arc lamp',
    sku,
    offers: { price, priceCurrency: 'EUR', availability },
  }
  return page(
    `<html><head><script type="application/ld+json">${JSON.stringify(data)}</script></head></html>`,
  )
}
const down: FetchPage = async () => {
  throw new Error('down')
}

function pin(id: string, changes: Partial<Pin> = {}): Promise<Pin> {
  return savePin(db, {
    id,
    url: `https://shop.example/${id}`,
    hostname: 'shop.example',
    title: 'Arc lamp',
    summary: '',
    entities: [],
    text: '',
    selection: null,
    source: 'page',
    why: null,
    pinnedAt: now,
    structured: 'local',
    product: lamp,
    eventAt: null,
    suggestedWatch: null,
    watch: null,
    shareId: null,
    vectors: null,
    ...changes,
  })
}

async function arm(id: string, fetchPage = shop(120), at = now): Promise<Pin> {
  const saved = (await db.pins.get(id)) ?? (await pin(id))
  const result = await armWatch(saved, 'price', { db, fetchPage, deviceId: 'd1', now: at })
  if (!result.ok) throw new Error(result.reason)
  return result.pin
}

function run(fetchPage: FetchPage, at = now + 2 * DAY) {
  const notify = vi.fn()
  return { notify, done: runDueWatches({ db, fetchPage, notify, now: () => at }) }
}

describe('armWatch', () => {
  it('takes the baseline from the background fetch, not from the open tab', async () => {
    await pin('a', { product: { ...lamp, priceMinor: 9000 } })
    const armed = await arm('a')
    expect(armed.watch).toMatchObject({
      kind: 'price',
      state: 'armed',
      deviceId: 'd1',
      dropPercent: 5,
      baseline: { priceMinor: 12000 },
    })
    const check = await db.checks.get('a')
    expect(check).toMatchObject({ watchId: armed.watch?.id, failures: 0, unreachable: false })
    expect(check).toMatchObject({ source: 'json-ld', offerKey: 'shop.example\n1\nsku=L1' })
    expect(check?.nextCheckAt).toBeGreaterThanOrEqual(now + DAY)
    expect(await db.outbox.get('a')).toMatchObject({ updatedAt: armed.updatedAt })
  })

  it.each<[string, 'price' | 'availability', FetchPage, RegExp]>([
    ['the site refuses', 'price', down, /does not let Pin check/],
    ['there is no markup', 'price', page('<h1>Arc lamp</h1><b>£120</b>'), /does not state/],
    ['there is no price', 'price', shop(0), /one clear price/],
    ['it is another product', 'price', shop(120, 'InStock', 'L2'), /could not find this product/],
    ['it is in stock', 'availability', shop(120), /in stock now/],
    ['stock is unknown', 'availability', shop(120, 'PreOrder'), /could not tell/],
  ])('fails with a reason when %s', async (_, kind, fetchPage, reason) => {
    const saved = await pin('a')
    const result = await armWatch(saved, kind, { db, fetchPage, deviceId: 'd1', now })
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(reason) })
    expect(await db.checks.count()).toBe(0)
    expect((await db.pins.get('a'))?.watch).toBeNull()
  })

  it('fails when the pin was deleted during the fetch', async () => {
    const saved = await pin('a')
    const fetchPage: FetchPage = async (url) => {
      await deletePin(db, 'a')
      return shop(120)(url)
    }
    expect(await armWatch(saved, 'price', { db, fetchPage, deviceId: 'd1', now })).toMatchObject({
      ok: false,
    })
    expect(await db.checks.count()).toBe(0)
  })

  it('arms an event without a fetch and pings once in its last day', async () => {
    const saved = await pin('a', { eventAt: now + 5 * DAY })
    const options = { db, fetchPage: down, deviceId: 'd1', now }
    expect(await armWatch(saved, 'event', options)).toMatchObject({ ok: true })
    expect((await db.checks.get('a'))?.nextCheckAt).toBe(now + 4 * DAY)
    const early = run(down, now + 4 * DAY - 1)
    await early.done
    expect(early.notify).not.toHaveBeenCalled()
    const due = run(down, now + 4 * DAY + HOUR)
    await due.done
    expect(due.notify).toHaveBeenCalledExactlyOnceWith('a')
  })

  it('never pings after the event', async () => {
    const saved = await pin('a', { eventAt: now + 2 * DAY })
    await armWatch(saved, 'event', { db, fetchPage: down, deviceId: 'd1', now })
    const late = run(down, now + 2 * DAY)
    await late.done
    expect(late.notify).not.toHaveBeenCalled()
    expect(await db.checks.count()).toBe(0)
    const again = await armWatch(saved, 'event', {
      db,
      fetchPage: down,
      deviceId: 'd1',
      now: now + DAY,
    })
    expect(again).toMatchObject({ ok: false })
  })
})

describe('runDueWatches', () => {
  it('stores the change before it notifies, and notifies once', async () => {
    await arm('a')
    const notify = vi.fn(async (id: string) => {
      expect((await db.pins.get(id))?.watch).toMatchObject({
        state: 'fired',
        change: 'EUR 120.00 to EUR 72.00',
      })
      expect(await db.checks.count()).toBe(0)
    })
    const options = { db, fetchPage: shop(72), notify, now: () => now + 2 * DAY }
    await runDueWatches(options)
    await runDueWatches({ ...options, fetchPage: shop(50), now: () => now + 9 * DAY })
    expect(notify).toHaveBeenCalledExactlyOnceWith('a')
  })

  it('notifies and fetches once when two runs overlap', async () => {
    await arm('a')
    const fetchPage = shop(72)
    const first = run(fetchPage)
    const second = run(fetchPage)
    await Promise.all([first.done, second.done])
    expect(fetchPage).toHaveBeenCalledTimes(1)
    expect(first.notify.mock.calls.length + second.notify.mock.calls.length).toBe(1)
  })

  it('does not ping for an event that began during the run', async () => {
    let clock = now + 5 * DAY - 1000
    await arm('a')
    const event = await pin('b', { eventAt: now + 5 * DAY })
    await armWatch(event, 'event', { db, fetchPage: down, deviceId: 'd1', now })
    const slow: FetchPage = async (url) => {
      clock += 15_000
      return shop(120)(url)
    }
    const notify = vi.fn()
    await runDueWatches({ db, fetchPage: slow, notify, now: () => clock })
    expect(notify).not.toHaveBeenCalled()
  })

  it('checks a pin at most once a day', async () => {
    await arm('a')
    const fetchPage = shop(120)
    await run(fetchPage, now + DAY - 1).done
    expect(fetchPage).not.toHaveBeenCalled()
    await run(fetchPage).done
    await run(fetchPage, now + 3 * DAY - 1).done
    expect(fetchPage).toHaveBeenCalledTimes(1)
  })

  it('does not edit the pin unless the watch fires', async () => {
    const armed = await arm('a')
    await run(shop(120)).done
    expect((await db.pins.get('a'))?.updatedAt).toBe(armed.updatedAt)
  })

  it.each<[string, () => Promise<unknown>]>([
    ['deleted', () => deletePin(db, 'a')],
    ['unwatched', () => updatePin(db, 'a', { watch: null })],
    ['armed again', () => arm('a')],
  ])('stays quiet when the pin is %s during the check', async (_, act) => {
    await arm('a')
    const { notify, done } = run(async (url) => {
      await act()
      return shop(72)(url)
    })
    await done
    expect(notify).not.toHaveBeenCalled()
    expect((await db.pins.get('a'))?.watch?.state).not.toBe('fired')
  })

  it('drops checks whose watch another device has taken over', async () => {
    const armed = await arm('a')
    if (!armed.watch) throw new Error('not armed')
    await updatePin(db, 'a', { watch: { ...armed.watch, id: 'other', deviceId: 'd2' } })
    const fetchPage = shop(72)
    await run(fetchPage).done
    expect(fetchPage).not.toHaveBeenCalled()
    expect(await db.checks.count()).toBe(0)
  })

  it('checks ten a run, one at a time, longest overdue first', async () => {
    for (let index = 0; index < 12; index++)
      await arm(`p${index}`, shop(120), now - index * HOUR * 3)
    let open = 0
    const seen: string[] = []
    const fetchPage: FetchPage = async (url) => {
      expect(++open).toBe(1)
      seen.push(url)
      await Promise.resolve()
      open--
      return shop(120)(url)
    }
    await run(fetchPage).done
    expect(seen).toHaveLength(10)
    expect(seen.some((url) => /p[01]$/.test(url))).toBe(false)
    await run(fetchPage).done
    expect(seen).toHaveLength(12)
  })

  it('marks a check unreachable after 14 failures in a row, until it works again', async () => {
    await arm('a')
    let at = now
    const checkWith = async (fetchPage: FetchPage) => {
      at += 2 * DAY
      await run(fetchPage, at).done
      return db.checks.get('a')
    }
    for (let count = 1; count <= 13; count++) {
      expect(await checkWith(down)).toMatchObject({ failures: count, unreachable: false })
    }
    expect(await checkWith(shop(0))).toMatchObject({ failures: 14, unreachable: true })
    expect(await checkWith(shop(120))).toMatchObject({ failures: 0, unreachable: false })
  })

  it('counts another kind of markup, or another offer, as a failure', async () => {
    await arm('a')
    const tags = `<meta property="og:title" content="Arc lamp"><meta property="product:retailer_item_id" content="L1">
      <meta property="product:price:amount" content="72"><meta property="product:price:currency" content="EUR">`
    const sample = { '@type': 'Product', name: 'Arc lamp', sku: 'L1' }
    const offers = { name: 'Fabric sample', price: 72, priceCurrency: 'EUR' }
    const other = `<script type="application/ld+json">${JSON.stringify({ ...sample, offers })}</script>`
    for (const [index, html] of [tags, other].entries()) {
      const { notify, done } = run(page(html), now + (index + 1) * 2 * DAY)
      await done
      expect(notify).not.toHaveBeenCalled()
      expect(await db.checks.get('a')).toMatchObject({ failures: index + 1 })
    }
  })

  it('goes on when a notification fails', async () => {
    await arm('a')
    await arm('b')
    const logged = vi.spyOn(console, 'error').mockReturnValue()
    const notify = vi.fn().mockRejectedValue(new Error('blocked'))
    await runDueWatches({ db, fetchPage: shop(72), notify, now: () => now + 2 * DAY })
    expect(notify).toHaveBeenCalledTimes(2)
    expect(logged).toHaveBeenCalledTimes(2)
  })
})

describe('fetchPage', () => {
  function respond(body: BodyInit, init: ResponseInit = {}) {
    const headers = { 'content-type': 'text/html', ...init.headers }
    const stub = vi.fn(
      async (_url: string, _init: RequestInit) => new Response(body, { ...init, headers }),
    )
    vi.stubGlobal('fetch', stub)
    return stub
  }

  it('asks as a stranger', async () => {
    const stub = respond('<p>hi')
    expect(await realFetchPage('https://shop.example/a')).toEqual({
      url: 'https://shop.example/a',
      html: '<p>hi',
    })
    expect(stub.mock.calls[0]?.[1]).toMatchObject({
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: expect.any(AbortSignal),
    })
  })

  it('honours the charset of the header or the page', async () => {
    const pound = Uint8Array.of(0xa3, 0x35)
    respond(pound, { headers: { 'content-type': 'text/html; charset=ISO-8859-1' } })
    expect((await realFetchPage('https://shop.example/a')).html).toBe('£5')
    const tag = new TextEncoder().encode('<meta charset="windows-1252">')
    respond(new Uint8Array([...tag, ...pound]))
    expect((await realFetchPage('https://shop.example/a')).html).toContain('£5')
    respond('<p>€', { headers: { 'content-type': 'text/html; charset=nonsense' } })
    expect((await realFetchPage('https://shop.example/a')).html).toBe('<p>€')
  })

  it('does not hang on a page of endless tags', () => {
    const time = cpuTime(() => {
      for (const markup of ['<b>', '<', '&amp;']) {
        expect(() => parsePage(markup.repeat(1_000_000))).toThrow('too much markup')
      }
      parsePage('<b>'.repeat(29_000))
    })
    expect(time).toBeLessThan(3000)
  })

  it('refuses errors, other files, huge pages and other protocols', async () => {
    respond('no', { status: 403 })
    await expect(realFetchPage('https://shop.example/a')).rejects.toThrow('403')
    respond('%PDF', { headers: { 'content-type': 'application/pdf' } })
    await expect(realFetchPage('https://shop.example/a')).rejects.toThrow('application/pdf')
    respond('x'.repeat(5_000_001))
    await expect(realFetchPage('https://shop.example/a')).rejects.toThrow('larger')
    await expect(realFetchPage('file:///C:/a')).rejects.toThrow('file:')
  })
})
