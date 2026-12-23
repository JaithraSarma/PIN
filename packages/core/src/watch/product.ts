import type { Product } from '../types.ts'
import { isCurrency, parseAmount, parsePrice } from './price.ts'

type Json = Record<string, unknown>

/** `settled` means the page says something about the offer, even if that is "it depends". */
interface Found {
  product: Product
  settled: boolean
}

function isJson(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function list(value: unknown): unknown[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

function nodes(value: unknown): Json[] {
  return list(value).filter(isJson)
}

function string(value: unknown): string | null {
  const [first] = list(value)
  if (typeof first !== 'string' && typeof first !== 'number') return null
  return String(first).replace(/\s+/g, ' ').trim() || null
}

function hasType(node: Json, type: RegExp): boolean {
  return list(node['@type']).some((name) => typeof name === 'string' && type.test(name))
}

function meta(doc: Document, ...names: string[]): string | null {
  for (const name of names) {
    const value = doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)
    const content = value?.getAttribute('content')?.trim()
    if (content) return content
  }
  return null
}

function readJsonLd(doc: Document): Json[] {
  const found: Json[] = []
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data: unknown
    try {
      data = JSON.parse(script.textContent ?? '')
    } catch {
      continue // A broken block says nothing. The page may have others.
    }
    for (const top of nodes(data)) {
      for (const node of [top, ...nodes(top['@graph'])]) {
        found.push(node, ...nodes(node.mainEntity))
      }
    }
  }
  return found
}

const SCOPE = '[itemscope]'

/** Microdata in the shape of JSON-LD, so that one reader serves both. */
function readScope(scope: Element): Json {
  const node: Json = { '@type': (scope.getAttribute('itemtype') ?? '').split(/\s+/) }
  for (const element of scope.querySelectorAll('[itemprop]')) {
    if (element.parentElement?.closest(SCOPE) !== scope) continue
    const value = element.hasAttribute('itemscope')
      ? readScope(element)
      : (element.getAttribute('content') ?? element.getAttribute('href') ?? element.textContent)
    for (const name of (element.getAttribute('itemprop') ?? '').split(/\s+/)) {
      node[name] = [...list(node[name]), value]
    }
  }
  return node
}

function readMicrodata(doc: Document): Json[] {
  return [...doc.querySelectorAll('[itemscope][itemtype*="schema.org/Product"]')]
    .filter((scope) => !scope.parentElement?.closest('[itemtype*="schema.org/Product"]'))
    .map(readScope)
}

function words(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** The nodes about this page's own subject. Shops also mark up related items. */
function aboutPage(doc: Document, candidates: Json[]): Json[] {
  const names = new Set(candidates.map((node) => words(string(node.name) ?? '')))
  if (names.size <= 1) return candidates
  const headings = [doc.querySelector('h1')?.textContent, meta(doc, 'og:title')]
    .map((text) => words(text ?? ''))
    .filter(Boolean)
  const matching = candidates.filter((node) => headings.includes(words(string(node.name) ?? '')))
  return new Set(matching.map((node) => words(string(node.name) ?? ''))).size === 1 ? matching : []
}

function stockOf(value: unknown): boolean | null {
  const status = string(value)
    ?.toLowerCase()
    .replace(/[\s_-]/g, '')
  if (!status) return null
  if (/(?:^|\/)(?:instock|limitedavailability|onlineonly)$/.test(status)) return true
  if (/(?:^|\/)(?:outofstock|oos|soldout|discontinued)$/.test(status)) return false
  return null
}

/** `undefined` when the offer has no price, `null` when it has one that cannot be trusted. */
function readPrice(
  offer: Json,
): { priceMinor: number | null; currency: string | null } | undefined {
  // List prices, member prices and prices per kilo are not what a visitor pays.
  const specifications = nodes(offer.priceSpecification).filter(
    (spec) =>
      spec.priceType === undefined &&
      spec.validForMemberTier === undefined &&
      spec.referenceQuantity === undefined &&
      spec.billingDuration === undefined,
  )
  const sources = offer.price === undefined ? specifications : [offer]
  const low = offer.lowPrice
  if (!sources.length && low === undefined) return undefined
  const [source] = sources
  const currency = string(source?.priceCurrency ?? offer.priceCurrency)?.toUpperCase() ?? null
  if (!currency || !isCurrency(currency)) return { priceMinor: null, currency: null }
  const raw = source ? source.price : low
  const amounts = new Set(
    list(raw).map((value) =>
      typeof value === 'string' || typeof value === 'number' ? parseAmount(value, currency) : null,
    ),
  )
  const [priceMinor = null] = amounts
  const isRange =
    !source && (string(offer.highPrice) === null || string(offer.highPrice) !== string(low))
  const isSingle = amounts.size === 1 && sources.length <= 1 && !isRange
  return { priceMinor: isSingle ? priceMinor : null, currency }
}

function offersOf(node: Json): Json[] {
  const direct = nodes(node.offers).flatMap((offer) => {
    const nested = nodes(offer.offers)
    return nested.length ? nested : [offer]
  })
  return direct.length ? direct : nodes(node.hasVariant).flatMap(offersOf)
}

function pathOf(value: unknown, base: string): string | null {
  const url = URL.parse(string(value) ?? '', base)
  return url && url.pathname + url.search
}

function readProducts(doc: Document, url: string, all: Json[]): Found | null {
  const candidates = all.filter((node) =>
    hasType(node, /(?:^|\/)(?:Product|ProductGroup|IndividualProduct)$/),
  )
  const matching = aboutPage(doc, candidates)
  const named = matching.find((node) => string(node.name))
  if (!named) return null

  let offers = matching.flatMap(offersOf)
  // When the address names a variant, only that variant counts.
  const page = pathOf(url, url)
  const forThisUrl = offers.filter((offer) => offer.url && pathOf(offer.url, url) === page)
  if (page?.includes('?') && forThisUrl.length) offers = forThisUrl

  const prices = offers.map(readPrice).filter((price) => price !== undefined)
  const [price] = prices
  const agreed = prices.every(
    (other) => other.priceMinor === price?.priceMinor && other.currency === price?.currency,
  )
  const stock = offers.map((offer) => stockOf(offer.availability))
  const inStock = stock.includes(true)
    ? true
    : stock.length && stock.every((status) => status === false)
      ? false
      : null
  return {
    settled: prices.length > 0,
    product: {
      name: string(named.name) as string,
      priceMinor: agreed ? (price?.priceMinor ?? null) : null,
      currency: agreed ? (price?.currency ?? null) : null,
      inStock,
      sku: string(named.sku) ?? string(named.gtin13) ?? string(named.gtin) ?? string(named.mpn),
    },
  }
}

function readMeta(doc: Document): Found | null {
  const name = meta(doc, 'og:title')
  const amount = meta(doc, 'product:price:amount', 'og:price:amount')
  const currency = meta(doc, 'product:price:currency', 'og:price:currency')?.toUpperCase()
  if (!name || !amount || !currency || !isCurrency(currency)) return null
  return {
    settled: true,
    product: {
      name,
      priceMinor: parseAmount(amount, currency),
      currency,
      inStock: stockOf(meta(doc, 'product:availability', 'og:availability')),
      sku: meta(doc, 'product:retailer_item_id'),
    },
  }
}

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
  /^(?:add to (?:cart|basket|bag|trolley)|buy(?: it)? now|in den (?:warenkorb|einkaufswagen)|ajouter au panier|añadir (?:al carrito|a la cesta)|aggiungi al carrello|in winkelwagen|do koszyka|カートに入れる)$/i
const NOT_THE_PRICE =
  'del, s, strike, nav, aside, footer, [hidden], [class*="old-price" i], [class*="price-old" i], [class*="oldprice" i], [class*="was-price" i], [class*="price-was" i], [class*="strike" i], [class*="compare" i], [class*="related" i], [class*="recommend" i], [class*="similar" i], [class*="shipping" i]'

/** For pages without markup: every price next to the only heading has to be the same one. */
function readVisible(doc: Document, url: string): Found | null {
  const headings = doc.querySelectorAll('h1')
  const heading = headings[0]
  const name = string(heading?.textContent)
  if (!heading || !name || headings.length > 1) return null
  const buttons = doc.querySelectorAll('button, input[type="submit"], a[role="button"]')
  const canBuy = [...buttons].some((button) =>
    BUY.test(string(button.textContent) ?? string(button.getAttribute('value')) ?? ''),
  )
  if (!canBuy) return null

  const region =
    doc.documentElement.getAttribute('lang')?.match(/^[a-z]{2,3}-([a-z]{2})$/i)?.[1] ??
    new URL(url).hostname.split('.').at(-1) ??
    ''
  const local = REGION_CURRENCY[region.toLowerCase()] ?? null

  const selector = '[class*="price" i], [id*="price" i], [data-testid*="price" i]'
  for (let area = heading.parentElement; area; area = area.parentElement) {
    const elements = [...area.querySelectorAll(selector)].filter(
      (element) =>
        !element.closest(NOT_THE_PRICE) &&
        // Raised cents read as "$1299", so such a price is not usable.
        /\d/.test(element.textContent ?? '') &&
        !element.querySelector(selector),
    )
    if (!elements.length) continue
    const prices = elements.map((element) => {
      const text = element.textContent ?? ''
      if (element.querySelector('sup') || text.length > 200) return null
      return parsePrice(text) ?? (local && /[$¥￥]|kr/.test(text) ? parsePrice(text, local) : null)
    })
    const [price] = prices
    const agreed = prices.every(
      (other) => other?.priceMinor === price?.priceMinor && other?.currency === price?.currency,
    )
    if (!price || !agreed) return null
    return { settled: true, product: { name, ...price, inStock: null, sku: null } }
  }
  return null
}

/** What the page sells, from the most to the least explicit source. A price it is unsure of is null. */
export function extractProduct(doc: Document, url: string): Product | null {
  let unpriced: Product | null = null
  const sources = [
    () => readProducts(doc, url, readJsonLd(doc)),
    () => readProducts(doc, url, readMicrodata(doc)),
    () => readMeta(doc),
    () => readVisible(doc, url),
  ]
  for (const source of sources) {
    const found = source()
    if (!found) continue
    if (found.settled) {
      const { product } = found
      return unpriced
        ? {
            ...product,
            name: unpriced.name,
            sku: unpriced.sku ?? product.sku,
            inStock: unpriced.inStock ?? product.inStock,
          }
        : product
    }
    unpriced ??= found.product
  }
  return unpriced
}

function startOf(event: Json): number | null {
  const start = string(event.startDate)
  if (!start || /Cancelled|Postponed/i.test(string(event.eventStatus) ?? '')) return null
  // A date alone would be read as midnight in London. The visitor's own midnight is closer.
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(start) ? `${start}T00:00` : start)
  return Number.isNaN(time) ? null : time
}

export function extractEventAt(doc: Document): number | null {
  const events = readJsonLd(doc).filter((node) => hasType(node, /(?:^|\/)\w*(?:Event|Festival)$/))
  const starts = new Set(aboutPage(doc, events).map(startOf))
  const [start = null] = starts
  return starts.size === 1 ? start : null
}
