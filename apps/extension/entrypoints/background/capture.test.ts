import 'fake-indexeddb/auto'
import { deletePin, hashUrl, PinDb, savePin } from '@pin/core/db'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import type { PageReport } from '../../utils/messages'
import { readStatus, setSetting } from '../../utils/settings'
import { applyCapture, considerPage, recordVisit } from './capture'
import { labelHandPinned, labelVisit, tidyCapture } from './capture-log'
import { deleteEverything } from './delete-everything'
import { testPage, testPin } from './testing'

const DAY = 24 * 60 * 60 * 1000
const now = Date.UTC(2027, 0, 10)
const url = 'https://example.com/a'

let db: PinDb
let registered: { id: string; excludeMatches?: string[] }[]
let allowed: boolean

beforeEach(async () => {
  db = new PinDb(crypto.randomUUID())
  registered = []
  allowed = true
  vi.spyOn(browser.permissions, 'contains').mockImplementation(async () => allowed)
  vi.spyOn(browser.scripting, 'getRegisteredContentScripts').mockImplementation(
    async () => registered as never,
  )
  vi.spyOn(browser.scripting, 'registerContentScripts').mockImplementation(async (scripts) => {
    registered.push(...scripts)
  })
  vi.spyOn(browser.scripting, 'unregisterContentScripts').mockImplementation(async () => {
    registered = []
  })
  await setSetting(db, 'capture', true)
  await applyCapture(db)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await db.delete()
})

/** Someone read it to the end and copied from it. */
function report(overrides: Partial<PageReport['signals']> = {}, page = testPage()): PageReport {
  return {
    viewId: 1,
    page,
    signals: {
      activeSeconds: 400,
      scrollDepth: 1,
      wordCount: 1200,
      selections: 1,
      copies: 1,
      addedToCart: false,
      setPriceAlert: false,
      priceMinor: null,
      currency: null,
      ogType: 'article',
      schemaTypes: [],
      hasPasswordField: false,
      hasVideo: false,
      linkDensity: 0.1,
      ...overrides,
    },
  }
}
/** A candidate that is not worth saving. */
const skimmed = () =>
  report({ activeSeconds: 21, scrollDepth: 0.1, selections: 0, copies: 0, wordCount: 3000 })

describe('permission', () => {
  it('runs only while the user wants it and the browser allows it', async () => {
    expect(registered).toHaveLength(1)
    allowed = false
    await applyCapture(db)
    expect(registered).toHaveLength(0)
    expect(await recordVisit(db, url, now)).toBe(false)
    expect(await considerPage(db, report(), now)).toBe('refused')
    allowed = true
    await applyCapture(db)
    expect(registered).toHaveLength(1)
    await setSetting(db, 'capture', false)
    // Tabs that are open already keep the old script, so a pause has to work before it is removed.
    expect(await considerPage(db, report(), now)).toBe('refused')
    await applyCapture(db)
    expect(registered).toHaveLength(0)
    expect(await db.pins.count()).toBe(0)
    expect(await db.visits.count()).toBe(0)
  })

  it('ends as the last choice says when choices overlap', async () => {
    await setSetting(db, 'capture', false)
    const paused = applyCapture(db)
    await setSetting(db, 'capture', true)
    await Promise.all([paused, applyCapture(db)])
    expect(registered).toHaveLength(1)
  })

  it('says so when the browser does not take the script, and recovers', async () => {
    const logged = vi.spyOn(console, 'error').mockReturnValue()
    vi.mocked(browser.scripting.registerContentScripts).mockRejectedValueOnce(new Error('pattern'))
    await applyCapture(db)
    expect(logged).toHaveBeenCalledTimes(1)
    expect((await readStatus(db)).capture).toBe('failed')
    expect(await recordVisit(db, url, now)).toBe(false)
    await applyCapture(db)
    expect((await readStatus(db)).capture).toBe('on')
    allowed = false
    await applyCapture(db)
    expect((await readStatus(db)).capture).toBe('needs-permission')
  })

  it('keeps out of blocked sites and their subdomains', async () => {
    await setSetting(db, 'blockedSites', ['example.com'])
    await applyCapture(db)
    expect(registered[0]?.excludeMatches).toEqual(['*://*.example.com/*'])
    const inside = 'https://blog.example.com/a'
    expect(await recordVisit(db, inside, now)).toBe(false)
    expect(await considerPage(db, report({}, testPage({ url: inside })), now)).toBe('refused')
    expect(await recordVisit(db, 'https://notexample.com/a', now)).toBe(true)
  })
})

describe('a change that comes while a page is being handled', () => {
  beforeEach(() => {
    vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({} as never)
    vi.spyOn(browser.permissions, 'getAll').mockImplementation(async () => ({ origins: [] }))
  })

  it.each<[string, () => Promise<unknown>]>([
    ['delete everything', () => deleteEverything(db, false)],
    ['pause', () => setSetting(db, 'capture', false)],
    ['block the site', () => setSetting(db, 'blockedSites', ['example.com'])],
  ])('leaves no trace: %s', async (_, change) => {
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    // Hashing the address is the one step that waits outside the database.
    const hashing = vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (...input) => {
      await change()
      return digest(...input)
    })
    expect(await recordVisit(db, url, now)).toBe(false)
    await setSetting(db, 'capture', true)
    await setSetting(db, 'blockedSites', [])
    await applyCapture(db)
    expect(await considerPage(db, report(), now)).toBe('refused')
    expect(hashing).toHaveBeenCalledTimes(2)
    for (const table of [db.pins, db.visits, db.captureLog, db.outbox]) {
      expect(await table.count()).toBe(0)
    }
    expect(await db.settings.get('captureLinks')).toBeUndefined()
  })
})

describe('private pages', () => {
  it.each([
    'https://mybank.bank.example/statement',
    'https://example.com/login',
    'https://example.com/account/orders',
    'https://mail.example.com/u/0',
    'http://192.168.0.1/status',
    'http://localhost:3000/a',
  ])('leaves no trace of %s', async (address) => {
    expect(await recordVisit(db, address, now)).toBe(false)
    expect(await considerPage(db, report({}, testPage({ url: address })), now)).toBe('refused')
    for (const table of [db.pins, db.visits, db.captureLog, db.outbox]) {
      expect(await table.count()).toBe(0)
    }
  })

  it('does not save a page with a password field', async () => {
    await considerPage(db, report({ hasPasswordField: true }), now)
    expect(await db.pins.count()).toBe(0)
    expect(await db.captureLog.count()).toBe(0)
  })
})

describe('visits', () => {
  it('keeps hashes for seven days', async () => {
    await recordVisit(db, `${url}?utm_source=x`, now - 8 * DAY)
    await recordVisit(db, url, now - DAY)
    await recordVisit(db, url, now)
    expect(await db.visits.toArray()).toEqual([
      { urlHash: await hashUrl(url), times: [now - DAY, now] },
    ])
    await tidyCapture(db, now + 6.5 * DAY)
    expect((await db.visits.toArray())[0]?.times).toEqual([now])
    await tidyCapture(db, now + 8 * DAY)
    expect(await db.visits.count()).toBe(0)
  })
})

describe('deciding', () => {
  it('pins a page that was read, says why, and does it once', async () => {
    expect(await considerPage(db, report(), now)).toBe('pinned')
    expect(await considerPage(db, report({ activeSeconds: 500 }), now)).toBe('passed')
    const pins = await db.pins.toArray()
    expect(pins).toMatchObject([{ source: 'auto', url, selection: null }])
    expect(pins[0]?.why?.reasons.length).toBeGreaterThan(0)
  })

  it('leaves a pin made by hand alone', async () => {
    await savePin(db, testPin('a', { url }))
    await considerPage(db, report(), now)
    expect(await db.pins.toArray()).toMatchObject([{ id: 'a', source: 'page' }])
  })

  it('never brings back a page the user threw out', async () => {
    await considerPage(db, report(), now)
    await deletePin(db, (await db.pins.toArray())[0]?.id ?? '')
    await considerPage(db, report(), now)
    expect(await db.pins.count()).toBe(0)
  })
})

describe('the capture log', () => {
  const labels = async () => (await db.captureLog.toArray()).map((row) => row.label)

  it('has one row per visit, without an address', async () => {
    await considerPage(db, skimmed(), now)
    await considerPage(db, skimmed(), now)
    expect(await db.pins.count()).toBe(0)
    const rows = await db.captureLog.toArray()
    expect(rows).toEqual([
      { id: 1, features: expect.any(Array), score: expect.any(Number), label: null },
    ])
  })

  it('learns from what happens to an automatic pin', async () => {
    await considerPage(db, report(), now)
    const [pin] = await db.pins.toArray()
    await labelVisit(db, pin?.id ?? '', 'save')
    expect(await labels()).toEqual(['save'])
    await labelVisit(db, pin?.id ?? '', 'ignore')
    expect(await labels()).toEqual(['ignore'])
    await labelVisit(db, 'a pin made by hand', 'save')
    expect(await db.captureLog.count()).toBe(1)
  })

  it('learns when the user pins what it passed over, and then lets go of the pin', async () => {
    await considerPage(db, skimmed(), now)
    const pin = await savePin(db, testPin('a', { url }))
    await labelHandPinned(db, pin)
    expect(await labels()).toEqual(['save'])
    await labelVisit(db, pin.id, 'ignore')
    expect(await labels()).toEqual(['save'])
  })

  it('keeps the newest 2,000 rows and drops links to hashed addresses after a week', async () => {
    const row = { features: [], score: 0, label: null }
    await db.captureLog.bulkPut(Array.from({ length: 2005 }, (_, i) => ({ id: i + 10, ...row })))
    await considerPage(db, skimmed(), now) // row 1, the oldest
    await tidyCapture(db, Date.now())
    expect(await db.captureLog.count()).toBe(2000)
    expect(await db.captureLog.get(1)).toBeUndefined()
    await considerPage(db, { ...skimmed(), viewId: 9_000 }, now)
    await tidyCapture(db, Date.now() + 8 * DAY)
    expect((await db.settings.get('captureLinks'))?.value).toEqual({})
  })
})
