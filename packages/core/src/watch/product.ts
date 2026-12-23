import type { Product, ProductSource } from '../types.ts'
import { boundedText, ownerWithin } from './dom.ts'
import { isSameProduct } from './evaluate.ts'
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
const MAX_TERMS_DEPTH = 3

export interface Reading {
  product: Product
  source: ProductSource
  /** The host, and the terms of the offers that the price and the stock belong to. */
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
  if (!['string', 'number', 'boolean'].includes(typeof first)) return null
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
  const statuses = list(value).slice(0, MAX_VALUES)
  const isEvery = (pattern: RegExp) =>
    statuses.length > 0 &&
    statuses.every((status) => pattern.test((string(status) ?? '').replace(/[\s_-]/g, '')))
  if (isEvery(/(?:^|\/)(?:instock|limitedavailability|onlineonly)$/i)) return true
  if (isEvery(/(?:^|\/)(?:outofstock|oos|soldout|discontinued)$/i)) return false
  return null
}

/** A date alone would be read as midnight in London. The visitor's own midnight is closer. */
function timeOf(date: string): number {
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T00:00` : date)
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
  'priceComponentType', // all of its values are fees or parts of a price
]
const PLAIN_TYPE =
  /^(?:.*[/:])?(?:Offer|AggregateOffer|OfferForPurchase|PriceSpecification|UnitPriceSpecification)?$/

/** Whether an offer or a price specification states what anyone pays for one piece now. */
function isNormal(terms: Json, now: number): boolean {
  const unit = string(terms.unitCode) ?? string(terms.unitText)
  const priceType = string(terms.priceType)
  const from = string(terms.validFrom)
  return (
    CONDITIONS.every((name) => terms[name] === undefined || terms[name] === null) &&
    (terms['@type'] === undefined || hasType(terms, PLAIN_TYPE)) &&
    (priceType === null || /SalePrice$/.test(priceType)) &&
    // C62 and EA are the codes for one piece.
    (unit === null || /^(?:C62|EA)$/i.test(unit)) &&
    // Many shops leave an old end date in place, so only the start counts.
    (from === null || timeOf(from) <= now)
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

const LIST_PRICE = /(?:ListPrice|SRP|RegularPrice|StrikethroughPrice)$/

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
    if (LIST_PRICE.test(string(specification.priceType) ?? '')) return false
    const amount = amountOf(string(specification.price))
    return amount === null || amount === priceMinor
  })
  return isExplainedAway ? null : { priceMinor, currency }
}

function parseUrl(value: unknown, base: string): URL | null {
  const [address] = list(value)
  return typeof address === 'string' && address.length <= MAX_URL_CHARS
    ? URL.parse(address, base)
    : null
}

// Fields that move while the offer stays the same. Everything else belongs to its terms.
const MOVING =
  /^@|price$|^price(?:Currency|Type|ValidUntil)$|^availab|^valid(?:From|Through|Until)$|date|time$|^inventory|^quantity|level$|count$|stock|rating|review|shipping|delivery|image|thumbnail|description|^offers$/i

/** Every other field, down to the plain values, one a line. */
function termsOf(node: Json, page: URL, path = '', depth = 0): string[] {
  return Object.entries(node).flatMap(([name, value]) => {
    if (MOVING.test(name)) return []
    return list(value).flatMap((each) => {
      if (isJson(each)) {
        // The old price comes and goes with a sale.
        const isOldPrice = LIST_PRICE.test(string(each.priceType) ?? '')
        if (isOldPrice || depth === MAX_TERMS_DEPTH) return []
        return termsOf(each, page, `${path}${name}.`, depth + 1)
      }
      const url = name === 'url' ? parseUrl(each, page.href) : null
      const text = url ? url.pathname + url.search : string(each)
      return text === null ? [] : [`${path}${name}=${text}`]
    })
  })
}

function joinTerms(lines: string[]): string {
  return lines.sort().join('\n')
}

/** An offer with what the product or the offer around it adds. */
interface Listed {
  offer: Json
  sku: string | null
  url: unknown
  isNormal: boolean
  terms: string[]
}

type Container = Omit<Listed, 'offer'>

const NO_CONTAINER: Container = { sku: null, url: null, isNormal: true, terms: [] }

function listOffers(product: Json, page: URL, now: number, around = NO_CONTAINER): Listed[] {
  const isVariant = around !== NO_CONTAINER
  // The name is compared as part of the product, and the description of a product is only prose.
  const plain = Object.entries(product).filter(
    ([name, value]) =>
      name !== 'description' && (isVariant || name !== 'name') && !nodes(value).length,
  )
  const own: Container = {
    sku: string(product.sku) ?? around.sku,
    url: product.url ?? around.url,
    isNormal: around.isNormal && isNew(product.itemCondition),
    terms: [...around.terms, joinTerms(termsOf(Object.fromEntries(plain), page))],
  }
  const listed = nodes(product.offers).flatMap((each) => {
    const offer = listOffer(each, own, product, page, now)
    const nested = nodes(each.offers)
    return nested.length
      ? nested.map((inner) => listOffer(inner, offer, product, page, now))
      : [offer]
  })
  if (listed.length || isVariant) return listed
  return nodes(product.hasVariant)
    .slice(0, MAX_OFFERS + 1)
    .flatMap((variant) => listOffers(variant, page, now, own))
}

function listOffer(offer: Json, around: Container, product: Json, page: URL, now: number): Listed {
  return {
    offer,
    sku: string(offer.sku) ?? around.sku,
    url: offer.url ?? around.url,
    isNormal: around.isNormal && isNormal(offer, now) && isForThisProduct(offer, product),
    terms: [...around.terms, joinTerms(termsOf(offer, page))],
  }
}

/** The offers for this address: one variant if it names one, otherwise all. */
function offersFor(page: URL, offers: Listed[]): Listed[] {
  const query = page.searchParams
  // Content scripts in Firefox cannot iterate over what values() and keys() return.
  const values = [...query].map(([, value]) => value).filter(Boolean)
  const matching: Listed[] = []
  let isVariant = query.has('variant')
  for (const offer of offers) {
    const url = parseUrl(offer.url, page.href)
    const own = url?.pathname === page.pathname ? url.searchParams : null
    const names = own ? [...own].map(([name]) => name) : []
    if (names.some((name) => query.has(name))) isVariant = true
    const isAddress =
      own !== null &&
      (names.length > 0 || !page.search) &&
      names.every((name) => own.get(name) === query.get(name)) &&
      own.get('variant') === query.get('variant')
    if (isAddress || (offer.sku !== null && values.includes(offer.sku))) matching.push(offer)
  }
  return matching.length || isVariant ? matching : offers
}

interface Found extends Omit<Reading, 'source'> {
  hasOffer: boolean
}

function readNodes(doc: Document, page: URL, all: Json[], now: number): Found | null {
  const candidates = all.filter((node) =>
    hasType(node, /(?:^|\/)(?:Product|ProductGroup|IndividualProduct)$/),
  )
  const matching = aboutPage(doc, candidates)
  const named = matching.find((node) => string(node.name))
  const name = string(named?.name)
  if (!named || !name) return null

  const listed = matching.flatMap((node) => listOffers(node, page, now))
  const offers = (listed.length > MAX_OFFERS ? [] : offersFor(page, listed)).filter(
    (each) => each.isNormal,
  )
  const [price = null, ...others] = offers.map(({ offer }) => readPrice(offer, now))
  const isAgreed = others.every(
    (other) => other?.priceMinor === price?.priceMinor && other?.currency === price?.currency,
  )
  const stock = offers.map(({ offer }) => stockOf(offer.availability))
  const isSoldOut = stock.length > 0 && stock.every((status) => status === false)
  const terms = new Set(offers.flatMap((each) => each.terms))
  return {
    hasOffer: listed.length > 0,
    offerKey: [page.host, offers.length, ...[...terms].filter(Boolean).sort()].join('\n'),
    product: {
      name,
      priceMinor: (isAgreed && price?.priceMinor) || null,
      currency: (isAgreed && price?.currency) || null,
      inStock: stock.includes(true) ? true : isSoldOut ? false : null,
      sku: string(named.sku) ?? string(named.gtin13) ?? string(named.gtin) ?? string(named.mpn),
    },
  }
}

/**
 * What the page sells, all of it from the first kind of markup that has an offer. Shops also publish
 * a name and a rating alone in one kind, and the price in the next.
 */
export function readProduct(doc: Document, url: string, now = Date.now()): Reading | null {
  const sources = [
    ['json-ld', readJsonLd],
    ['microdata', readMicrodata],
    ['meta', readMeta],
  ] as const
  let unpriced: Reading | null = null
  for (const [source, read] of sources) {
    const found = readNodes(doc, new URL(url), read(doc), now)
    if (!found || (unpriced && !isSameProduct(unpriced.product, found.product))) continue
    const { hasOffer, product, offerKey } = found
    if (hasOffer) return { product, source, offerKey }
    unpriced ??= { product, source, offerKey }
  }
  return unpriced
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
