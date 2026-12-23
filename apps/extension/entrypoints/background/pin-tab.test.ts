import 'fake-indexeddb/auto'
import { PinDb } from '@pin/core/db'
import type { PageExtract } from '@pin/core/types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { pinTab } from './pin-tab'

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
  await pinTab(db, 1, { source: 'selection', text: 'line one line two' })
  expect(await db.pins.toArray()).toMatchObject([
    { source: 'selection', selection: 'line one\nline two' },
  ])
})

it('uses the menu text when the selection is inside a frame', async () => {
  pageReturns({ selection: null })
  await pinTab(db, 1, { source: 'selection', text: 'framed' })
  expect(await db.pins.toCollection().first()).toMatchObject({ selection: 'framed' })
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
