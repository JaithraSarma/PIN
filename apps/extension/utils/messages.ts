export interface PinTabMessage {
  type: 'pin-tab'
  tabId: number
}

export type PinResult = { ok: true } | { ok: false; reason: string }
