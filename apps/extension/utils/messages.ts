import type { Signals } from '@pin/core/capture'
import type { Result, ShareResult, SharesResult } from '@pin/core/cloud'
import type { PageExtract, WatchKind } from '@pin/core/types'

export type { Result, ShareResult, SharesResult }

export interface PageReport {
  /** The same for every report about one visit to a page. */
  viewId: number
  /** Without the address, which is in `page`, and the visits, which the background counts. */
  signals: Omit<Signals, 'url' | 'visits7d'>
  page: PageExtract
}

/** What the capture script may send. The answer says whether it should go on. */
export interface SiteMessages {
  visit: { request: { url: string }; reply: boolean }
  'page-report': { request: PageReport; reply: boolean }
}

/** What Pin's own pages may send. They use the functions in client.ts. */
export interface UiMessages {
  'pin-tab': { request: { tabId: number }; reply: Result }
  /** Answered with plain numbers, because Chrome messages cannot carry an Int8Array. */
  embed: { request: { texts: string[]; kind: 'query' | 'passage' }; reply: number[] | null }
  'pin-opened': { request: { pinId: string }; reply: Result }
  'delete-pin': { request: { pinId: string }; reply: Result }
  /** Marks on the page of this tab what the user pinned from it. */
  'highlight-tab': { request: { tabId: number }; reply: Result }
  /** Finds the text by its words, because its place in the list may have changed. */
  'remove-selection': { request: { pinId: string; text: string }; reply: Result }
  'request-watch': {
    request: { pinId: string; kind: WatchKind; dropPercent: number | null }
    reply: Result
  }
  /** Arms what was requested, if the permission is there by now. */
  'finish-watch': { request: { pinId: string }; reply: Result }
  /** After a refused permission. Leaves an earlier watch alone. */
  'drop-watch-request': { request: { pinId: string }; reply: Result }
  'cancel-watch': { request: { pinId: string }; reply: Result }
  'set-capture': { request: { on: boolean }; reply: Result }
  'set-blocked-sites': { request: { sites: string[] }; reply: Result }
  'set-groq-key': { request: { key: string | null }; reply: Result }
  'resume-groq': { request: object; reply: Result }
  'pins-imported': { request: object; reply: Result }
  'sync-now': { request: object; reply: Result }
  'send-code': { request: { email: string }; reply: Result }
  'sign-in': { request: { email: string; code: string }; reply: Result }
  'create-vault': { request: { passphrase: string }; reply: Result }
  'unlock-vault': { request: { passphrase: string }; reply: Result }
  'sign-out': { request: object; reply: Result }
  share: { request: { pinId: string }; reply: ShareResult }
  unshare: { request: { pinId: string }; reply: Result }
  'list-shares': { request: object; reply: SharesResult }
  'remove-share': { request: { shareId: string }; reply: Result }
  'delete-everything': { request: { cloud: boolean }; reply: Result }
}

type Contract<M> = { [K in keyof M]: { request: object; reply: unknown } }
export type Handlers<M extends Contract<M>> = {
  [K in keyof M]: (message: M[K]['request']) => Promise<M[K]['reply']>
}
/** `tabId` is where the message came from, as the browser says. */
export type SiteHandlers = {
  [K in keyof SiteMessages]: (
    message: SiteMessages[K]['request'],
    tabId: number,
  ) => Promise<SiteMessages[K]['reply']>
}
