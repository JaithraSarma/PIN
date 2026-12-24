import type { PinDb } from '@pin/core/db'
import { cleanUrl } from '@pin/core/privacy'
import { selections } from '@pin/core/selections'
import { browser } from 'wxt/browser'
import { markTexts } from './mark-texts'

const NAME = 'pin-selection'
// Both colours are set, so that it is readable on light and on dark pages.
const STYLE = `::highlight(${NAME}) { background-color: #ffe27a; color: #1a1a1a; }`

/**
 * Marks on the page what the user pinned from it, and clears marks that are out of date. The tab's
 * own address decides whose texts it gets, never something that the page said.
 */
export async function highlightTab(db: PinDb, tabId: number): Promise<void> {
  try {
    // The browser gives the address only where Pin has access.
    const { url } = await browser.tabs.get(tabId)
    if (!url || !/^https?:/.test(url)) return
    // Pages do not see a text fragment in their address.
    const address = url.replace(/#?(:~:.*)?$/, '')
    const pin = await db.pins.get({ url: cleanUrl(address) })
    const target = { tabId } // without frames, so only the page itself
    const [injection] = await browser.scripting.executeScript({
      target,
      func: markTexts,
      args: [address, NAME, pin ? selections(pin) : []],
    })
    if (injection?.result) await browser.scripting.insertCSS({ target, css: STYLE })
  } catch (error) {
    console.warn('Nothing could be marked on the page', error)
  }
}
