import { type PinDb, savePin } from '@pin/core/db'
import type { PageExtract } from '@pin/core/types'
import { browser } from 'wxt/browser'
import type { PinResult } from '../../utils/messages'

export type PinRequest = { source: 'page' } | { source: 'selection'; text: string }

export async function pinTab(db: PinDb, tabId: number, request: PinRequest): Promise<PinResult> {
  let page: PageExtract | undefined
  try {
    const [injection] = await browser.scripting.executeScript({
      target: { tabId },
      files: ['/extract.js'],
    })
    page = injection?.result as PageExtract | undefined
  } catch (error) {
    console.warn('Page could not be read', error)
  }
  if (!page) return { ok: false, reason: 'The browser does not let extensions read this page.' }

  const { protocol, hostname } = new URL(page.url)
  if (protocol !== 'https:' && protocol !== 'http:') {
    return { ok: false, reason: 'Only web pages can be pinned.' }
  }

  try {
    await savePin(db, {
      id: crypto.randomUUID(),
      url: page.url,
      hostname,
      title: page.title,
      summary: page.description,
      entities: [],
      text: page.text,
      // The page's own copy keeps line breaks, but cannot see a selection inside a frame.
      selection: request.source === 'selection' ? (page.selection ?? request.text) : null,
      source: request.source,
      why: null,
      pinnedAt: Date.now(),
      structured: 'pending',
      product: page.product,
      eventAt: page.eventAt,
      suggestedWatch: null,
      watch: null,
      shareId: null,
      vectors: null,
    })
  } catch (error) {
    console.error('Pin could not be saved', error)
    return { ok: false, reason: 'The pin could not be saved. Your disk may be full.' }
  }
  return { ok: true }
}
