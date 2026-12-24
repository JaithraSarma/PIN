import 'fake-indexeddb/auto'
import { PinDb } from '@pin/core/db'
import type { PageExtract } from '@pin/core/types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { getSetting } from '../../utils/settings'
import { pinTab, reportPin } from './pin-tab'

let db: PinDb

beforeEach(() => {
  db = new PinDb(crypto.randomUUID())
})

afterEach(async () => {
  vi.restoreAllMocks()
  await db.delete()
})

function pageReturns(overrides: Partial<PageExtract>) {
  const result: PageExtract = {
    url: 'https://example.com/a',
    title: 'A',
    description: 'About A',
    siteName: null,
    text: 'text',
    wordCount: 1,
    selection: null,
    product: null,
    eventAt: null,
    ...overrides,
  }
  vi.spyOn(browser.scripting, 'executeScript').mockImplementation(async () => [
    { frameId: 0, documentId: '', result },
  ])
}

it('stores a selection only when asked to', async () => {
  pageReturns({ selection: 'line one\nline two' })
  await pinTab(db, 1, { source: 'page' })
  expect(await db.pins.toCollection().first()).toMatchObject({
    source: 'page',
    selection: null,
    summary: 'About A',
  })
  await pinTab(db, 1, { source: 'selection', text: 'line one line two', frameId: 0 })
  expect(await db.pins.toArray()).toMatchObject([
    { source: 'selection', selection: 'line one\nline two' },
  ])
})

it('pins what is selected from the popup, and says so', async () => {
  pageReturns({ selection: 'line one\nline two' })
  expect(await pinTab(db, 1, { source: 'popup' })).toEqual({
    ok: true,
    notice: 'Pinned the text you selected.',
  })
  expect(await db.pins.toArray()).toMatchObject([
    { source: 'selection', selection: 'line one\nline two' },
  ])
  pageReturns({ url: 'https://example.com/b' })
  expect(await pinTab(db, 1, { source: 'popup' })).toEqual({ ok: true })
  expect(await db.pins.get({ url: 'https://example.com/b' })).toMatchObject({ source: 'page' })
})

it('uses the menu text for a selection inside a frame, not a stale one on the page', async () => {
  pageReturns({ selection: 'stale' })
  await pinTab(db, 1, { source: 'selection', text: 'framed', frameId: 7 })
  expect(await db.pins.toCollection().first()).toMatchObject({ selection: 'framed' })
})

it('says why a selection was not added, and keeps the others', async () => {
  pageReturns({ selection: 'first' })
  await pinTab(db, 1, { source: 'selection', text: 'first', frameId: 0 })
  pageReturns({ selection: 'x'.repeat(20_000) })
  const result = await pinTab(db, 1, { source: 'selection', text: 'x', frameId: 0 })
  expect(result).toEqual({
    ok: false,
    reason:
      'Pin keeps up to 20,000 characters of selected text for one page, so this text was not added. Select less, or remove a text from the pin first.',
  })
  expect(await db.pins.toArray()).toMatchObject([{ selection: 'first' }])
})

it('stores the clean address and what the page says about itself', async () => {
  pageReturns({
    url: 'https://shop.example/lamp?utm_source=x&id=1#top',
    title: 'Arc lamp | Shop',
    siteName: 'Shop',
    product: { name: 'Arc lamp', priceMinor: 12000, currency: 'EUR', inStock: true, sku: null },
  })
  await pinTab(db, 1, { source: 'page' })
  expect(await db.pins.toCollection().first()).toMatchObject({
    url: 'https://shop.example/lamp?id=1',
    hostname: 'shop.example',
    title: 'Arc lamp',
    suggestedWatch: 'price',
    structured: 'local',
  })
})

it('waits for Groq only with a key, and never for a private page', async () => {
  await db.settings.put({ key: 'groqKey', value: 'gsk_x' })
  pageReturns({})
  await pinTab(db, 1, { source: 'page' })
  pageReturns({ url: 'https://secure.bank.example/statement' })
  await pinTab(db, 1, { source: 'page' })
  const pins = await db.pins.orderBy('hostname').toArray()
  expect(pins.map((pin) => pin.structured)).toEqual(['pending', 'local'])
})

it('tells a page that cannot be read from one the browser protects', async () => {
  const warned = vi.spyOn(console, 'warn').mockReturnValue()
  const logged = vi.spyOn(console, 'error').mockReturnValue()
  const inject = vi.spyOn(browser.scripting, 'executeScript')
  inject.mockImplementation(async () => [{ frameId: 0, documentId: '', result: undefined }])
  expect(await pinTab(db, 1, { source: 'page' })).toEqual({
    ok: false,
    reason: 'This page could not be read.',
  })
  expect(logged).toHaveBeenCalled()
  inject.mockRejectedValue(new Error('Cannot access a chrome:// URL'))
  expect(await pinTab(db, 1, { source: 'page' })).toEqual({
    ok: false,
    reason: 'The browser does not let extensions read this page.',
  })
  expect(warned).toHaveBeenCalled()
})

it('keeps the last result, and clears it and its badge on the next success', async () => {
  const badge = (tabId: number) => browser.action.getBadgeText({ tabId })
  await reportPin(db, 1, { ok: false, reason: 'No.' }, 'menu')
  expect(await getSetting(db, 'lastPin')).toMatchObject({ ok: false, reason: 'No.' })
  expect(await badge(1)).toBe('!')
  await reportPin(db, 2, { ok: true }, 'popup')
  expect(await getSetting(db, 'lastPin')).toMatchObject({ ok: true, reason: null })
  expect(await badge(1)).toBe('')
  expect(await badge(2)).toBe('')
})

it('refuses anything but web pages', async () => {
  pageReturns({ url: 'file:///C:/notes.html' })
  expect(await pinTab(db, 1, { source: 'page' })).toEqual({
    ok: false,
    reason: 'Only web pages can be pinned.',
  })
  expect(await db.pins.count()).toBe(0)
})

it('reports a failed write', async () => {
  pageReturns({})
  const logged = vi.spyOn(console, 'error').mockReturnValue()
  vi.spyOn(db.pins, 'put').mockRejectedValue(new Error('QuotaExceededError'))
  expect(await pinTab(db, 1, { source: 'page' })).toMatchObject({ ok: false })
  expect(logged).toHaveBeenCalled()
})
