import 'fake-indexeddb/auto'
import { PinDb, savePin } from '@pin/core/db'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { browser } from 'wxt/browser'
import { highlightTab } from './highlight'
import { testPin } from './testing'

const url = 'https://glass.example/article'
let db: PinDb

const get = vi.fn()
const executeScript = vi.fn()
const insertCSS = vi.fn()

beforeEach(async () => {
  db = new PinDb(crypto.randomUUID())
  await savePin(db, testPin('a', { url, selection: 'new', earlierSelections: ['old'] }))
  vi.resetAllMocks()
  executeScript.mockResolvedValue([{ result: true }])
  Object.assign(browser.tabs, { get })
  Object.assign(browser.scripting, { executeScript, insertCSS })
})
afterEach(() => db.delete())

const given = () => executeScript.mock.calls.map(([{ target, args }]) => [target, args[0], args[2]])

it('gives the texts of the pin to the top frame of its tab, with the address to check', async () => {
  get.mockResolvedValue({ url: `${url}?utm_source=x#:~:text=old` })
  await highlightTab(db, 7)
  expect(get).toHaveBeenCalledWith(7)
  expect(given()).toEqual([[{ tabId: 7 }, `${url}?utm_source=x`, ['new', 'old']]])
  expect(insertCSS).toHaveBeenCalledTimes(1)
})

it('gives nothing to a page that is not pinned, but clears old marks there', async () => {
  executeScript.mockResolvedValue([{ result: false }])
  get.mockResolvedValue({ url: 'https://glass.example/other' })
  await highlightTab(db, 7)
  expect(given()).toEqual([[{ tabId: 7 }, 'https://glass.example/other', []]])
  expect(insertCSS).not.toHaveBeenCalled()
})

it('stays out of pages without access and pages that are not on the web', async () => {
  for (const tab of [{}, { url: 'chrome://version' }]) {
    get.mockResolvedValue(tab)
    await highlightTab(db, 7)
  }
  expect(executeScript).not.toHaveBeenCalled()
})

it('never fails, because it only adds to what the user did', async () => {
  const warned = vi.spyOn(console, 'warn').mockReturnValue()
  get.mockResolvedValue({ url })
  executeScript.mockRejectedValue(new Error('Cannot access contents of the page'))
  await highlightTab(db, 7)
  get.mockRejectedValue(new Error('No tab with id: 7'))
  await highlightTab(db, 7)
  expect(warned).toHaveBeenCalledTimes(2)
})
