import { type PinDb, SelectionsTooLongError, savePin } from '@pin/core/db'
import { MAX_TEXT_CHARS, type PageExtract } from '@pin/core/types'
import { browser } from 'wxt/browser'
import type { Result } from '../../utils/messages'
import { getSetting, setSetting } from '../../utils/settings'
import { labelHandPinned } from './capture-log'
import { newPin } from './new-pin'

export type PinRequest =
  | { source: 'page' }
  /** The text that is selected on the page, or the page when there is none. */
  | { source: 'popup' }
  /** What the menu says was selected, and in which frame. */
  | { source: 'selection'; text: string; frameId: number | undefined }

const TOO_LONG = `Pin keeps up to ${MAX_TEXT_CHARS.toLocaleString('en')} characters of selected text for one page, so this text was not added. Select less, or remove a text from the pin first.`

async function readTab(tabId: number): Promise<PageExtract | string> {
  let injection: { result?: unknown; error?: unknown } | undefined
  try {
    ;[injection] = await browser.scripting.executeScript({
      target: { tabId },
      files: ['/extract.js'],
    })
  } catch (error) {
    console.warn('Page could not be opened for reading', error)
    return 'The browser does not let extensions read this page.'
  }
  if (injection?.result) return injection.result as PageExtract
  // Chrome gives an empty result when the script throws. Firefox adds the error.
  console.error('Page could not be read', injection?.error ?? injection)
  return 'This page could not be read.'
}

export async function pinTab(db: PinDb, tabId: number, request: PinRequest): Promise<Result> {
  const page = await readTab(tabId)
  if (typeof page === 'string') return { ok: false, reason: page }
  if (!/^https?:/.test(page.url)) return { ok: false, reason: 'Only web pages can be pinned.' }

  let selection = request.source === 'popup' ? page.selection : null
  if (request.source === 'selection') {
    // The page's own copy keeps line breaks, but says nothing about a selection inside a frame.
    selection = (request.frameId === 0 && page.selection) || request.text
  }
  const source = selection ? 'selection' : 'page'
  try {
    const draft = await newPin(db, page, { source, selection, why: null })
    await labelHandPinned(db, await savePin(db, draft))
  } catch (error) {
    if (error instanceof SelectionsTooLongError) return { ok: false, reason: TOO_LONG }
    console.error('Pin could not be saved', error)
    return { ok: false, reason: 'The pin could not be saved. Your disk may be full.' }
  }
  return selection ? { ok: true, notice: 'Pinned the text you selected.' } : { ok: true }
}

async function mark(tabId: number, text: string, title: string): Promise<void> {
  try {
    await browser.action.setBadgeText({ tabId, text })
    await browser.action.setTitle({ tabId, title })
  } catch (error) {
    console.warn('Tab is gone, so its button cannot be marked', error)
  }
}

/**
 * Keeps the result for the popup, because the toolbar button is often hidden. The context menu has
 * no window of its own, so it also marks the button.
 */
export async function reportPin(
  db: PinDb,
  tabId: number,
  result: Result,
  from: 'menu' | 'popup',
): Promise<void> {
  const previous = await getSetting(db, 'lastPin')
  const reason = result.ok ? null : result.reason
  await setSetting(db, 'lastPin', { ok: result.ok, reason, tabId, at: Date.now() })
  if (result.ok && previous && !previous.ok) await mark(previous.tabId, '', 'Pin')
  if (from === 'menu') await mark(tabId, result.ok ? 'OK' : '!', reason ?? 'Pinned')
}
