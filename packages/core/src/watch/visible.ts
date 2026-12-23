import type { Product } from '../types.ts'
import { boundedText, ownerWithin } from './dom.ts'
import { hasAmount, isPartialPrice, type Price, parsePrice } from './price.ts'

const REGION_CURRENCY: Record<string, string> = {
  us: 'USD',
  ca: 'CAD',
  au: 'AUD',
  nz: 'NZD',
  sg: 'SGD',
  hk: 'HKD',
  mx: 'MXN',
  jp: 'JPY',
  cn: 'CNY',
  se: 'SEK',
  no: 'NOK',
  dk: 'DKK',
}
const BUY =
  /^\s*(?:add to (?:cart|basket|bag|trolley)|buy(?: it)? now|in den (?:warenkorb|einkaufswagen)|ajouter au panier|añadir (?:al carrito|a la cesta)|aggiungi al carrello|in winkelwagen|do koszyka|カートに入れる)\s*$/i
const NOT_THE_PRICE =
  'script, style, template, del, s, strike, nav, aside, footer, [hidden], [class*="old-price" i], [class*="price-old" i], [class*="oldprice" i], [class*="was-price" i], [class*="price-was" i], [class*="strike" i], [class*="compare" i], [class*="related" i], [class*="recommend" i], [class*="similar" i], [class*="shipping" i]'

const PRICED = '[class*="price" i], [id*="price" i], [data-testid*="price" i]'
const INLINE = /^(?:A|ABBR|B|BDI|DATA|EM|FONT|I|INS|LABEL|MARK|SMALL|SPAN|STRONG|SUB|SUP|U|VAR)$/
const MAX_PRICED = 200
const MAX_AREA_ELEMENTS = 1500
const MAX_AREA_CHARS = 20_000

/** The part of the page around the heading, up to the first ancestor that also holds a price. */
function priceArea(doc: Document, heading: Element): Element | null {
  const priced = [...doc.querySelectorAll(PRICED)]
  if (!priced.length || priced.length > MAX_PRICED) return null
  const ancestors = new Map<Element, number>()
  for (let area = heading.parentElement; area && ancestors.size < 30; area = area.parentElement) {
    ancestors.set(area, ancestors.size)
  }
  let nearest: Element | null = null
  for (const element of priced) {
    const area = ownerWithin(element, ancestors)
    if (area && (!nearest || (ancestors.get(area) ?? 0) < (ancestors.get(nearest) ?? 0))) {
      nearest = area
    }
  }
  return nearest
}

/** The area's lines of text without old prices and other items, or null if it is too large to judge. */
function linesOf(area: Element): string[] | null {
  if (area.querySelectorAll('*').length > MAX_AREA_ELEMENTS) return null
  const copy = area.cloneNode(true) as Element
  for (const other of copy.querySelectorAll(NOT_THE_PRICE)) other.remove()
  for (const element of copy.querySelectorAll('*')) {
    // The space keeps "£49" and raised "90" from reading as £4990.
    const gap = INLINE.test(element.tagName.toUpperCase()) ? ' ' : '\n'
    element.before(gap)
    element.after(gap)
  }
  const text = copy.textContent ?? ''
  if (text.length > MAX_AREA_CHARS) return null
  return text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim())
}

function currencyOf(doc: Document, url: string): string | null {
  const region =
    doc.documentElement.getAttribute('lang')?.match(/^[a-z]{2,3}-([a-z]{2})$/i)?.[1] ??
    new URL(url).hostname.split('.').at(-1) ??
    ''
  return REGION_CURRENCY[region.toLowerCase()] ?? null
}

/**
 * For pages without markup. Every amount around the only heading has to be the same full price, and
 * nothing there may hint at a deposit, a unit price or a condition.
 */
export function readVisible(doc: Document, url: string): Product | null {
  const headings = doc.querySelectorAll('h1')
  const [heading] = headings
  const name = heading && boundedText(heading)?.replace(/\s+/g, ' ').trim()
  if (!heading || !name || headings.length > 1) return null
  const area = priceArea(doc, heading)
  if (!area) return null
  const buttons = doc.querySelectorAll('button, input[type="submit"], a[role="button"]')
  const canBuy = [...buttons]
    .slice(0, 500)
    .some((button) => BUY.test(boundedText(button) || button.getAttribute('value') || ''))
  if (!canBuy) return null

  const lines = linesOf(area)?.filter((line) => line && line !== name)
  if (!lines || isPartialPrice(lines.join('\n'))) return null
  const local = currencyOf(doc, url)
  let price: Price | null = null
  for (const line of lines.filter(hasAmount)) {
    const read = parsePrice(line) ?? (/[$¥￥]|kr/.test(line) ? parsePrice(line, local) : null)
    if (
      !read ||
      (price && (price.priceMinor !== read.priceMinor || price.currency !== read.currency))
    ) {
      return null
    }
    price = read
  }
  return price && { name, ...price, inStock: null, sku: null }
}
