import { PinDb } from '@pin/core/db'
import { browser } from 'wxt/browser'
import { defineBackground } from 'wxt/utils/define-background'
import type { EmbedMessage, PinResult, PinTabMessage } from '../../utils/messages'
import { embed } from './embedder'
import { type PinRequest, pinTab } from './pin-tab'

export default defineBackground(() => {
  const db = new PinDb()

  browser.runtime.onInstalled.addListener(async () => {
    await browser.contextMenus.removeAll()
    browser.contextMenus.create({ id: 'pin-page', title: 'Pin this page', contexts: ['page'] })
    browser.contextMenus.create({
      id: 'pin-selection',
      title: 'Pin selection',
      contexts: ['selection'],
    })
  })

  browser.contextMenus.onClicked.addListener(async (info, tab) => {
    if (tab?.id === undefined) return
    const request: PinRequest =
      info.menuItemId === 'pin-selection'
        ? { source: 'selection', text: info.selectionText ?? '' }
        : { source: 'page' }
    await showOnButton(tab.id, await pinTab(db, tab.id, request))
  })

  browser.runtime.onMessage.addListener(
    (
      message: PinTabMessage | EmbedMessage,
      _sender,
      sendResponse: (result: PinResult | number[] | null) => void,
    ) => {
      if (message.type === 'embed') {
        embed(message.texts, message.kind).then(
          (vectors) => sendResponse(Array.from(vectors)),
          (error) => {
            console.error('Text could not be embedded', error)
            sendResponse(null)
          },
        )
        return true
      }
      if (message.type !== 'pin-tab') return
      pinTab(db, message.tabId, { source: 'page' }).then(sendResponse)
      return true // keeps the channel open for the answer
    },
  )
})

// The context menu has no window of its own, so the toolbar button carries the outcome.
async function showOnButton(tabId: number, result: PinResult): Promise<void> {
  await browser.action.setBadgeText({ tabId, text: result.ok ? 'OK' : '!' })
  await browser.action.setTitle({ tabId, title: result.ok ? 'Pinned' : result.reason })
}
