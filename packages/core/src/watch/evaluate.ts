import type { PageExtract, Product, Watch, WatchKind } from '../types.ts'
import { formatPrice } from './price.ts'

export const DAY = 24 * 60 * 60 * 1000
export const DEFAULT_DROP_PERCENT = 5
// Nobody sells at a tenth of the price. A page that seems to is being misread.
const BELIEVABLE_DROP_PERCENT = 90
const SAME_NAME = 0.8
export const MAX_NAME_CHARS = 300

export interface Verdict {
  changed: boolean
  change: string | null
  /** Fired when changed, otherwise the watch as it was given. */
  watch: Watch
}

/** Only suggests what `armWatch` would accept. */
export function suggestWatch(
  page: Pick<PageExtract, 'product' | 'eventAt'>,
  now = Date.now(),
): WatchKind | null {
  if (page.eventAt !== null && page.eventAt - now > DAY) return 'event'
  if (page.product?.inStock === false) return 'availability'
  return page.product && page.product.priceMinor !== null ? 'price' : null
}

function nameWords(name: string): Set<string> {
  // "60% off" comes and goes with the sale.
  const text = name
    .slice(0, MAX_NAME_CHARS)
    .toLowerCase()
    .replace(/\d+\s?%(?:\s?off)?/g, ' ')
  return new Set(text.match(/[\p{L}\p{N}]+/gu) ?? [])
}

export function isSameProduct(a: Product, b: Product): boolean {
  if (a.sku && b.sku) return a.sku === b.sku
  const left = nameWords(a.name)
  const right = nameWords(b.name)
  const shared = [...left].filter((word) => right.has(word))
  // A different number is a different model or size, however alike the rest is.
  const differs = [...left, ...right].some(
    (word) => /\d/.test(word) && !(left.has(word) && right.has(word)),
  )
  return !differs && (2 * shared.length) / (left.size + right.size) >= SAME_NAME
}

/** Whether the page answered the question the watch asks, whatever the answer. */
export function isReadable(watch: Watch, observed: Product | null): observed is Product {
  if (!observed || !watch.baseline || !isSameProduct(watch.baseline, observed)) return false
  if (watch.kind === 'availability') return observed.inStock !== null
  if (observed.inStock === false) return true
  return (
    observed.priceMinor !== null &&
    observed.currency === watch.baseline.currency &&
    dropPercent(watch.baseline, observed) <= BELIEVABLE_DROP_PERCENT
  )
}

function dropPercent(baseline: Product, observed: Product): number {
  if (!baseline.priceMinor || observed.priceMinor === null) return 0
  return ((baseline.priceMinor - observed.priceMinor) * 100) / baseline.priceMinor
}

function findChange(watch: Watch, observed: Product | null, now: number): string | null {
  if (watch.kind === 'event') {
    const { eventAt } = watch
    return eventAt !== null && now >= eventAt - DAY && now < eventAt ? 'Starts within a day' : null
  }
  const { baseline } = watch
  if (!baseline || !isReadable(watch, observed)) return null
  if (watch.kind === 'availability') {
    return baseline.inStock === false && observed.inStock ? 'Back in stock' : null
  }
  // A lower price on something that cannot be bought is no news.
  if (observed.inStock === false || dropPercent(baseline, observed) < watch.dropPercent) return null
  if (baseline.priceMinor === null || observed.priceMinor === null || !observed.currency)
    return null
  if (observed.priceMinor >= baseline.priceMinor) return null
  const { currency } = observed
  const before = formatPrice({ priceMinor: baseline.priceMinor, currency })
  return `${before} to ${formatPrice({ priceMinor: observed.priceMinor, currency })}`
}

export function evaluateWatch(watch: Watch, observed: Product | null, now: number): Verdict {
  const change = watch.state === 'armed' ? findChange(watch, observed, now) : null
  if (change === null) return { changed: false, change, watch }
  return { changed: true, change, watch: { ...watch, state: 'fired', firedAt: now, change } }
}
