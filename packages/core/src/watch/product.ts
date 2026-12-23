import type { Product } from '../types.ts'
import { boundedText, ownerWithin } from './dom.ts'
import { isSameProduct, MAX_NAME_CHARS } from './evaluate.ts'
import { isCurrency, isPartialPrice, parseAmount } from './price.ts'
import { readVisible } from './visible.ts'

type Json = Record<string, unknown>

// A real product page stays far below these. Beyond them the page is treated as unreadable, so that a
// hostile one cannot keep the background busy.
const MAX_JSON_CHARS = 1_000_000
const MAX_NODES = 2000
const MAX_OFFERS = 300
const MAX_VALUES = 10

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

const PRODUCT = /schema\.org\/Product(?:\s|$)/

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
  return scopes
    .filter((scope) => !nested.has(scope) && PRODUCT.test(scope.getAttribute('itemtype') ?? ''))
    .map((scope) => records.get(scope) ?? {})
}

function readValue(element: Element): string | null {
  const isPrice = /price$/i.test(element.getAttribute('itemprop') ?? '')
  // The attribute may say 9.90 where the page says "9.90 per month".
  const context = isPrice && element.parentElement ? boundedText(element.parentElement) : null
  if (context && isPartialPrice(context)) return null
  return element.getAttribute('content') ?? element.getAttribute('href') ?? boundedText(element)
}

function words(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** The nodes about this page's own subject. Shops also mark up related items. */
function aboutPage(doc: Document, candidates: Json[]): Json[] {
  if (candidates.length > MAX_OFFERS) return []
  const nameOf = (node: Json) => words(string(node.name) ?? '')
  const heading = doc.querySelector('h1')
  const headings = [heading && boundedText(heading), meta(doc, 'og:title')]
    .map((text) => words(text ?? ''))
    .filter(Boolean)

  const names = new Set(candidates.map(nameOf))
  if (names.size > 1) {
    const matching = candidates.filter((node) => headings.includes(nameOf(node)))
    return new Set(matching.map(nameOf)).size === 1 ? matching : []
  }
  // A lone item can still be a related one, or an accessory whose name contains this product's.
  const own = [...new Set([...names].flatMap((name) => name.split(' ')))]
  const isNamed = headings.some((text) => {
    const present = new Set(text.split(' '))
    return own.filter((word) => present.has(word)).length / own.length > 0.8
  })
  return isNamed || !headings.length ? candidates : []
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

function isConditional(terms: Json): boolean {
  const unit = string(terms.unitCode) ?? string(terms.unitText)
  const labels = [terms.name, terms.description, terms.category].map(string).join('\n')
  const priceType = string(terms.priceType)
  return (
    CONDITIONS.some((name) => terms[name] !== undefined && terms[name] !== null) ||
    (terms['@type'] !== undefined &&
      !hasType(
        terms,
        /^(?:.*[/:])?(?:Offer|AggregateOffer|OfferForPurchase|PriceSpecification|UnitPriceSpecification)?$/,
      )) ||
    (priceType !== null && !/SalePrice$/.test(priceType)) ||
    terms.valueAddedTaxIncluded === false ||
    /false$/i.test(string(terms.valueAddedTaxIncluded) ?? '') ||
    // C62 and EA are the codes for one piece.
    (unit !== null && !/^(?:C62|EA)$/i.test(unit)) ||
    isPartialPrice(labels)
  )
}

/** Second-hand goods, leases and extras are listed as offers too. */
function isForThisProduct(offer: Json, product: Json): boolean {
  const condition = string(offer.itemCondition)
  const purpose = string(offer.businessFunction)
  const [item] = nodes(offer.itemOffered)
  const itemName = string(item?.name)
  return (
    (condition === null || /New(?:Condition)?$/i.test(condition)) &&
    (purpose === null || /Sell$/.test(purpose)) &&
    (itemName === null || words(itemName) === words(string(product.name) ?? ''))
  )
}

interface OfferPrice {
  priceMinor: number | null
  currency: string | null
}

const UNSURE: OfferPrice = { priceMinor: null, currency: null }

/** `undefined` when the offer has no price at all. */
function readPrice(offer: Json): OfferPrice | undefined {
  const specifications = nodes(offer.priceSpecification)
  const usable = specifications.filter((specification) => !isConditional(specification))
  const hasOwnPrice = offer.price !== undefined
  if (!hasOwnPrice && !specifications.length && offer.lowPrice === undefined) return undefined
  if (isConditional(offer)) return UNSURE

  let source = offer
  let raw = offer.price
  if (!hasOwnPrice && specifications.length) {
    // List prices may stand beside the price, but there has to be one that anyone can pay.
    const [only] = usable
    if (!only || usable.length > 1) return UNSURE
    source = only
    raw = only.price
  } else if (!hasOwnPrice) {
    raw = offer.lowPrice
    if (string(offer.highPrice) !== string(offer.lowPrice)) raw = null
  }

  const currency = string(source.priceCurrency ?? offer.priceCurrency)?.toUpperCase() ?? null
  if (!currency || !isCurrency(currency)) return UNSURE
  const values = list(raw)
  if (values.length > MAX_VALUES) return UNSURE
  const amounts = new Set(
    values.map((value) =>
      typeof value === 'string' || typeof value === 'number' ? parseAmount(value, currency) : null,
    ),
  )
  const [priceMinor = null] = amounts
  if (amounts.size !== 1 || priceMinor === null) return { priceMinor: null, currency }

  // "49.90" as the offer's price can turn out to be a monthly or unit price further in.
  const isExplainedAway = specifications.some(
    (specification) =>
      isConditional(specification) &&
      // An item that is not on sale has the same list price.
      !/(?:ListPrice|SRP|RegularPrice|StrikethroughPrice)$/.test(
        string(specification.priceType) ?? '',
      ) &&
      (string(specification.price) === null ||
        parseAmount(string(specification.price) ?? '', currency) === priceMinor),
  )
  return { priceMinor: isExplainedAway ? null : priceMinor, currency }
}

function ownOffers(node: Json): Json[] {
  return nodes(node.offers).flatMap((offer) => {
    const nested = nodes(offer.offers)
    return nested.length ? nested : [offer]
  })
}

function offersOf(node: Json): Json[] {
  const own = ownOffers(node)
  return own.length
    ? own
    : nodes(node.hasVariant)
        .slice(0, MAX_OFFERS + 1)
        .flatMap(ownOffers)
}

function pathOf(value: unknown, base: string): string | null {
  const [address] = list(value)
  if (typeof address !== 'string' || address.length > 2000) return null
  const url = URL.parse(address, base)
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
  const isTooMany = offers.length > MAX_OFFERS
  offers = offers.slice(0, MAX_OFFERS)
  // When the address names a variant, only that variant counts.
  const page = pathOf(url, url)
  const forThisUrl = offers.filter((offer) => offer.url && pathOf(offer.url, url) === page)
  if (page?.includes('?') && forThisUrl.length) offers = forThisUrl

  const prices = offers
    .map((offer) => {
      const price = readPrice(offer)
      return price && !isForThisProduct(offer, named) ? UNSURE : price
    })
    .filter((price) => price !== undefined)
  const [price] = prices
  const agreed =
    !isTooMany &&
    prices.every(
      (other) => other.priceMinor === price?.priceMinor && other.currency === price?.currency,
    )
  const stock = offers.map((offer) =>
    !isTooMany && isForThisProduct(offer, named) ? stockOf(offer.availability) : null,
  )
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
  // Shops with variants can repeat the tag for each of them.
  const tags = doc.querySelectorAll(
    'meta[property="product:price:amount"], meta[property="og:price:amount"]',
  )
  const amounts = new Set(
    [...tags].slice(0, MAX_NODES).map((tag) => tag.getAttribute('content')?.trim() ?? ''),
  )
  const currency = meta(doc, 'product:price:currency', 'og:price:currency')?.toUpperCase()
  if (!name || !amounts.size || !currency || !isCurrency(currency)) return null
  const values = new Set([...amounts].map((amount) => parseAmount(amount, currency)))
  const [priceMinor = null] = values
  return {
    settled: true,
    product: {
      name,
      priceMinor: values.size === 1 ? priceMinor : null,
      currency,
      inStock: stockOf(meta(doc, 'product:availability', 'og:availability')),
      sku: meta(doc, 'product:retailer_item_id'),
    },
  }
}

/** What the page sells, from the most to the least explicit source. A price it is unsure of is null. */
export function extractProduct(doc: Document, url: string): Product | null {
  let unpriced: Product | null = null
  const sources = [
    () => readProducts(doc, url, readJsonLd(doc)),
    () => readProducts(doc, url, readMicrodata(doc)),
    () => readMeta(doc),
    () => {
      const product = readVisible(doc, url)
      return product && { product, settled: true }
    },
  ]
  for (const source of sources) {
    const found = source()
    if (!found) continue
    const { product, settled } = found
    // The price of a related item must not end up under this product's name.
    if (unpriced && !isSameProduct(unpriced, product)) continue
    if (settled) {
      return {
        ...product,
        name: unpriced?.name ?? product.name,
        sku: unpriced?.sku ?? product.sku,
        inStock: unpriced?.inStock ?? product.inStock,
      }
    }
    unpriced ??= product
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
