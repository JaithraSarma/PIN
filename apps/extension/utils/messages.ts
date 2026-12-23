export interface PinTabMessage {
  type: 'pin-tab'
  tabId: number
}

export type PinResult = { ok: true } | { ok: false; reason: string }

/** Answered with a plain array of numbers, because Chrome messages cannot carry an Int8Array. */
export interface EmbedMessage {
  type: 'embed'
  texts: string[]
  kind: 'query' | 'passage'
}
