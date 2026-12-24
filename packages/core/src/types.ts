export const EMBEDDING_DIM = 384
export const MAX_TEXT_CHARS = 20_000
/** Here, so that the interface can name it without loading the encryption. */
export const MIN_PASSPHRASE_LENGTH = 12

export type PinSource = 'page' | 'selection' | 'auto'
export interface Entity {
  type: 'product' | 'person' | 'organization' | 'work' | 'topic' | 'place' | 'event'
  name: string
}

/** What extraction found on the page. Prices are integer minor units. */
export interface Product {
  name: string
  priceMinor: number | null
  currency: string | null
  inStock: boolean | null
  sku: string | null
}

export type WatchKind = 'price' | 'availability' | 'event'
export interface Watch {
  id: string // new uuid on every arm or re-arm
  kind: WatchKind
  deviceId: string // only this device checks it, so two devices cannot both ping
  armedAt: number
  baseline: Product | null
  dropPercent: number // price only, default 5
  eventAt: number | null
  state: 'armed' | 'fired'
  firedAt: number | null
  change: string | null // e.g. "EUR 120.00 to EUR 72.00", shown on the card
}

export interface Pin {
  id: string
  url: string // cleanUrl() output
  hostname: string
  title: string
  summary: string
  entities: Entity[]
  text: string // at most MAX_TEXT_CHARS
  selection: string | null // the newest; read all of them with `selections`
  selectedTexts?: string[] // all of them, newest first; versions before it only know `selection`
  source: PinSource
  why: { score: number; reasons: string[] } | null // auto pins only; feeds the debug chip
  pinnedAt: number
  updatedAt: number // max(Date.now(), previous + 1); see `improvePin` and `restorePin` for the rest
  restored?: true // came from an export; never changes, like `pinnedAt`
  structured: 'pending' | 'model' | 'local'
  product: Product | null
  eventAt: number | null
  suggestedWatch: WatchKind | null
  watch: Watch | null
  shareId: string | null
  vectors: Int8Array | null // passages x 384, unit vectors scaled by 127
}

/** Produced inside the page, sent to the background. */
export interface PageExtract {
  url: string
  title: string
  description: string
  siteName: string | null
  text: string
  wordCount: number
  selection: string | null // whole, however long
  product: Product | null
  eventAt: number | null
}

/** The kind of markup that a product was read from. */
export type ProductSource = 'json-ld' | 'microdata' | 'meta'

export interface Check {
  pinId: string
  watchId: string
  nextCheckAt: number
  failures: number
  unreachable: boolean
  // What the baseline was read from. Absent for events.
  source?: ProductSource
  offerKey?: string
}
