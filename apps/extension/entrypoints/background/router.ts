import { browser } from 'wxt/browser'
import type { Handlers, SiteHandlers, UiMessages } from '../../utils/messages'

type Sender = Parameters<Parameters<typeof browser.runtime.onMessage.addListener>[0]>[1]
type AnyHandler = (message: object, tabId?: number) => Promise<unknown>

function isOwnPage(sender: Sender): boolean {
  return (
    sender.id === browser.runtime.id &&
    sender.url?.startsWith(browser.runtime.getURL('/popup.html').replace('popup.html', '')) === true
  )
}

function isCaptureScript(sender: Sender, message: { url?: string; page?: { url: string } }) {
  const about = URL.parse(message.page?.url ?? message.url ?? '')
  return (
    sender.id === browser.runtime.id &&
    sender.tab?.id !== undefined &&
    !sender.tab.incognito &&
    sender.frameId === 0 &&
    about !== null &&
    about.origin === URL.parse(sender.url ?? '')?.origin
  )
}

/** The capture script runs beside untrusted pages, so it reaches nothing but its own two messages. */
export function listen(ui: Handlers<UiMessages>, site: SiteHandlers): void {
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const type = String(message?.type)
    let handler: AnyHandler | undefined
    let failure: unknown
    if (isOwnPage(sender)) {
      if (Object.hasOwn(ui, type)) handler = ui[type as keyof UiMessages] as AnyHandler
      failure = { ok: false, reason: 'Something went wrong. Try again.' }
    } else if (Object.hasOwn(site, type) && isCaptureScript(sender, message)) {
      handler = site[type as keyof SiteHandlers] as AnyHandler
      failure = false
    }
    if (!handler) {
      console.warn(`Message ${type} refused`)
      return
    }
    handler(message, sender.tab?.id).then(sendResponse, (error) => {
      console.error(`Message ${type} failed`, error)
      sendResponse(failure)
    })
    return true // keeps the channel open for the answer
  })
}
