import type { Product, ProductSource } from '../types.ts'
import { boundedText, ownerWithin } from './dom.ts'
import { isCurrency, type Price, parseAmount } from './price.ts'

type Json = Record<string, unknown>

// A real product page stays far below these. Beyond them the page is treated as unreadable, so that a
// hostile one cannot keep the background busy.
const MAX_JSON_CHARS = 1_000_000
const MAX_NODES = 2000
const MAX_OFFERS = 300
const MAX_VALUES = 10
const MAX_NAME_CHARS = 300
const MAX_URL_CHARS = 500
const DAY = 24 * 60 * 60 * 1000

export interface Reading {
  product: Product
  source: ProductSource
  /** Which offer the price and the stock belong to. */
  offerKey: string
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
  return String(first).slice(0, MAX_NAME_CHARS).replace(/\s+/g, ' ').trim() || null
}

function hasType(node: Json, type: RegExp): boolean {
  return list(node['@type']).some((name) => typeof name === 'string' && type.test(name))
}

function meta(doc: Document, ...names: string[]): string | null {
  for (const name of names) {
    const value = doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)
    const content = value?.getAttribute('content')?.trim()
    if (content) return content.slice(0, MAX_NAME_CHARS)
  }
  return null
}

function readJsonLd(doc: Document): Json[] {
  const found: Json[] = []
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    const source = script.textContent ?? ''
    if (source.length > MAX_JSON_CHARS) continue
    let data: unknown
    try {
      data = JSON.parse(source)
    } catch {
      continue // A broken block says nothing. The page may have others.
    }
    for (const top of nodes(data)) {
      for (const node of [top, ...nodes(top['@graph'])]) {
        for (const each of [node, ...nodes(node.mainEntity)]) found.push(each)
        if (found.length > MAX_NODES) return []
      }
    }
  }
  return found
}

/** Microdata in the shape of JSON-LD, so that one reader serves both. Properties hold lists. */
function readMicrodata(doc: Document): Json[] {
  const scopes = [...doc.querySelectorAll('[itemscope]')]
  const properties = [...doc.querySelectorAll('[itemprop]')]
  if (scopes.length > MAX_NODES || properties.length > MAX_NODES) return []

  const records = new Map<Element, Record<string, unknown[]>>()
  for (const scope of scopes) {
    records.set(scope, { '@type': (scope.getAttribute('itemtype') ?? '').split(/\s+/) })
  }
  const nested = new Set<Element>()
  for (const element of properties) {
    const scope = ownerWithin(element, records)
    if (!scope) continue
    if (records.has(element)) nested.add(element)
    const value = records.get(element) ?? readValue(element)
    for (const name of (element.getAttribute('itemprop') ?? '').split(/\s+/)) {
      const record = records.get(scope) ?? {}
      const values = Object.hasOwn(record, name) ? record[name] : undefined
      if (values) values.push(value)
      else record[name] = [value]
    }
  }
  return scopes.filter((scope) => !nested.has(scope)).map((scope) => records.get(scope) ?? {})
}

function readValue(element: Element): string | null {
  for (const name of ['content', 'href', 'datetime']) {
    const value = element.getAttribute(name)
    if (value !== null) return value
  }
  return boundedText(element)
}

/** Product meta tags in the same shape. */
function readMeta(doc: Document): Json[] {
  // Shops with variants can repeat the tag for each of them.
  const tags = doc.querySelectorAll(
    'meta[property="product:price:amount"], meta[property="og:price:amount"]',
  )
  if (!tags.length) return []
  const amounts = [...tags].slice(0, MAX_NODES).map((tag) => tag.getAttribute('content')?.trim())
  return [
    {
      '@type': 'Product',
      name: meta(doc, 'og:title'),
      sku: meta(doc, 'product:retailer_item_id'),
      url: meta(doc, 'og:url'),
      itemCondition: meta(doc, 'product:condition', 'og:condition'),
      offers: {
        price: [...new Set(amounts)],
        priceCurrency: meta(doc, 'product:price:currency', 'og:price:currency'),
        availability: meta(doc, 'product:availability', 'og:availability'),
      },
    },
  ]
}

function words(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Whether every word of `part` occurs in `text`. */
function contains(text: string, part: string): boolean {
  const present = new Set(text.split(' '))
  return part.split(' ').every((word) => present.has(word))
}

/** The nodes about this page's own subject. Shops also mark up related items. */
function aboutPage(doc: Document, candidates: Json[]): Json[] {
  if (candidates.length > MAX_OFFERS) return []
  const nameOf = (node: Json) => words(string(node.name) ?? '')
  const heading = doc.querySelector('h1')
  const headings = [heading && boundedText(heading), meta(doc, 'og:title')]
    .map((text) => words(text ?? ''))
    .filter(Boolean)

  let names = [...new Set(candidates.map(nameOf))]
  if (headings.length) {
    const exact = names.filter((name) => headings.includes(name))
    names = exact.length
      ? exact
      : names.filter((name) =>
          headings.some((text) => contains(text, name) || contains(name, text)),
        )
  }
  return names.length === 1 ? candidates.filter((node) => nameOf(node) === names[0]) : []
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

/** A date alone would be read as midnight in London. The visitor's own midnight is closer. */
function timeOf(date: string): number {
  return Date.parse(isDay(date) ? `${date}T00:00` : date)
}

function isDay(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date)
}

/** A date that cannot be read counts as out of force. */
function isInForce(terms: Json, now: number): boolean {
  const from = string(terms.validFrom)
  const ends = [terms.priceValidUntil, terms.validThrough].map(string)
  return (
    (from === null || timeOf(from) <= now) &&
    ends.every((end) => end === null || timeOf(end) + (isDay(end) ? DAY : 0) > now)
  )
}

// Any of these makes a price one that a visitor cannot simply pay for this product.
const CONDITIONS = [
  'validForMemberTier',
  'membershipPointsEarned',
  'eligibleCustomerType',
  'eligibleQuantity',
  'eligibleTransactionVolume',
  'eligibleDuration',
  'billingDuration',
  'billingIncrement',
  'billingStart',
  'referenceQuantity',
  'includesObject',
]
const PLAIN_TYPE =
  /^(?:.*[/:])?(?:Offer|AggregateOffer|OfferForPurchase|PriceSpecification|UnitPriceSpecification)?$/

/** Whether an offer or a price specification states what anyone pays for one piece now. */
function isNormal(terms: Json, now: number): boolean {
  const unit = string(terms.unitCode) ?? string(terms.unitText)
  const priceType = string(terms.priceType)
  return (
    CONDITIONS.every((name) => terms[name] === undefined || terms[name] === null) &&
    (terms['@type'] === undefined || hasType(terms, PLAIN_TYPE)) &&
    (priceType === null || /SalePrice$/.test(priceType)) &&
    // C62 and EA are the codes for one piece.
    (unit === null || /^(?:C62|EA)$/i.test(unit)) &&
    isInForce(terms, now)
  )
}

function isNew(condition: unknown): boolean {
  return list(condition)
    .slice(0, MAX_VALUES)
    .every((each) => /(?:^|[/:#])New(?:Condition)?$/i.test(string(each) ?? ''))
}

/** Second-hand goods, leases and extras are listed as offers too. */
function isForThisProduct(offer: Json, product: Json): boolean {
  const purpose = string(offer.businessFunction)
  const [item] = nodes(offer.itemOffered)
  const itemName = string(item?.name)
  return (
    isNew(offer.itemCondition) &&
    (purpose === null || /Sell$/.test(purpose)) &&
    (itemName === null || words(itemName) === words(string(product.name) ?? ''))
  )
}

function readPrice(offer: Json, now: number): Price | null {
  const specifications = nodes(offer.priceSpecification)
  let terms = offer
  let raw: unknown = offer.price ?? null
  if (raw === null && string(offer.lowPrice) !== null) {
    if (string(offer.lowPrice) === string(offer.highPrice)) raw = offer.lowPrice
  } else if (raw === null) {
    // List prices may stand beside the price, but there has to be one that anyone can pay.
    const [only, ...others] = specifications.filter((each) => isNormal(each, now))
    if (only && !others.length) {
      terms = only
      raw = only.price
    }
  }

  const currency = string(terms.priceCurrency ?? offer.priceCurrency)?.toUpperCase()
  if (!currency || !isCurrency(currency)) return null
  const amountOf = (value: unknown) =>
    typeof value === 'string' || typeof value === 'number' ? parseAmount(value, currency) : null
  const values = list(raw)
  if (values.length > MAX_VALUES) return null
  const amounts = new Set(values.map(amountOf))
  const [priceMinor = null] = amounts
  if (amounts.size !== 1 || priceMinor === null) return null

  // "49.90" as the offer's price can turn out to be a monthly or member price further in.
  const isExplainedAway = specifications.some((specification) => {
    if (isNormal(specification, now)) return false
    // An item that is not on sale has the same list price.
    const priceType = string(specification.priceType) ?? ''
    if (/(?:ListPrice|SRP|RegularPrice|StrikethroughPrice)$/.test(priceType)) return false
    const amount = amountOf(string(specification.price))
    return amount === null || amount === priceMinor
  })
  return isExplainedAway ? null : { priceMinor, currency }
}

/** An offer says little by itself. The address, SKU and condition can stand on what contains it. */
function inherit(parent: Json, child: Json): Json {
  return {
    ...child,
    sku: child.sku ?? parent.sku,
    url: child.url ?? parent.url,
    itemCondition: isNew(parent.itemCondition) ? child.itemCondition : parent.itemCondition,
  }
}

function ownOffers(node: Json): Json[] {
  return nodes(node.offers).flatMap((each) => {
    const offer = inherit(node, each)
    const nested = nodes(offer.offers)
    return nested.length ? nested.map((one) => inherit(offer, one)) : [offer]
  })
}

function offersOf(node: Json): Json[] {
  const own = ownOffers(node)
  if (own.length) return own
  return nodes(node.hasVariant)
    .slice(0, MAX_OFFERS + 1)
    .flatMap((variant) =>
      ownOffers(inherit(node, variant)).map((offer) => ({
        ...offer,
        name: offer.name ?? variant.name,
      })),
    )
}

function parseUrl(value: unknown, base: string): URL | null {
  const [address] = list(value)
  return typeof address === 'string' && address.length <= MAX_URL_CHARS
    ? URL.parse(address, base)
    : null
}

/** The offers for this address: one variant if it names one, otherwise all. */
function offersFor(page: URL, offers: Json[]): Json[] {
  const query = page.searchParams
  const values = [...query.values()].filter(Boolean)
  const matching: Json[] = []
  let isVariant = query.has('variant')
  for (const offer of offers) {
    const sku = string(offer.sku)
    const url = parseUrl(offer.url, page.href)
    const own = url?.pathname === page.pathname ? url.searchParams : null
    const names = own ? [...own.keys()] : []
    if (names.some((name) => query.has(name))) isVariant = true
    const isAddress =
      own !== null &&
      (names.length > 0 || !page.search) &&
      names.every((name) => own.get(name) === query.get(name)) &&
      own.get('variant') === query.get('variant')
    if (isAddress || (sku !== null && values.includes(sku))) matching.push(offer)
  }
  return matching.length || isVariant ? matching : offers
}

function keyOf(offer: Json, page: URL): string {
  const url = parseUrl(offer.url, page.href)
  return JSON.stringify([string(offer.sku), url && url.pathname + url.search, string(offer.name)])
}

function readNodes(
  doc: Document,
  page: URL,
  all: Json[],
  now: number,
): Omit<Reading, 'source'> | null {
  const candidates = all.filter((node) =>
    hasType(node, /(?:^|\/)(?:Product|ProductGroup|IndividualProduct)$/),
  )
  const matching = aboutPage(doc, candidates)
  const named = matching.find((node) => string(node.name))
  const name = string(named?.name)
  if (!named || !name) return null

  const listed = matching.flatMap(offersOf)
  const offers = (listed.length > MAX_OFFERS ? [] : offersFor(page, listed)).filter(
    (offer) => isNormal(offer, now) && isForThisProduct(offer, named),
  )
  const [price = null, ...others] = offers.map((offer) => readPrice(offer, now))
  const isAgreed = others.every(
    (other) => other?.priceMinor === price?.priceMinor && other?.currency === price?.currency,
  )
  const stock = offers.map((offer) => stockOf(offer.availability))
  const isSoldOut = stock.length > 0 && stock.every((status) => status === false)
  return {
    offerKey: offers
      .map((offer) => keyOf(offer, page))
      .sort()
      .join('\n'),
    product: {
      name,
      priceMinor: (isAgreed && price?.priceMinor) || null,
      currency: (isAgreed && price?.currency) || null,
      inStock: stock.includes(true) ? true : isSoldOut ? false : null,
      sku: string(named.sku) ?? string(named.gtin13) ?? string(named.gtin) ?? string(named.mpn),
    },
  }
}

/** What the page sells, all of it from the first kind of markup that describes it. */
export function readProduct(doc: Document, url: string, now = Date.now()): Reading | null {
  const sources = [
    ['json-ld', readJsonLd],
    ['microdata', readMicrodata],
    ['meta', readMeta],
  ] as const
  for (const [source, read] of sources) {
    const found = readNodes(doc, new URL(url), read(doc), now)
    if (found) return { ...found, source }
  }
  return null
}

/** A price or stock that the page is not clear about is null. */
export function extractProduct(doc: Document, url: string): Product | null {
  return readProduct(doc, url)?.product ?? null
}

function startOf(event: Json): number | null {
  const start = string(event.startDate)
  if (!start || /Cancelled|Postponed/i.test(string(event.eventStatus) ?? '')) return null
  const time = timeOf(start)
  return Number.isNaN(time) ? null : time
}

export function extractEventAt(doc: Document): number | null {
  const events = readJsonLd(doc).filter((node) => hasType(node, /(?:^|\/)\w*(?:Event|Festival)$/))
  const starts = new Set(aboutPage(doc, events).map(startOf))
  const [start = null] = starts
  return starts.size === 1 ? start : null
}
