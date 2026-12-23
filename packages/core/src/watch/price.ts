export interface Price {
  priceMinor: number
  currency: string
}

const KNOWN = new Set(Intl.supportedValuesOf('currency'))

// Signs that several currencies share are only read when the caller knows which one is meant.
const SIGNS: Record<string, string[]> = {
  US$: ['USD'],
  CA$: ['CAD'],
  C$: ['CAD'],
  AU$: ['AUD'],
  A$: ['AUD'],
  NZ$: ['NZD'],
  HK$: ['HKD'],
  S$: ['SGD'],
  R$: ['BRL'],
  $: ['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'MXN'],
  '€': ['EUR'],
  '£': ['GBP'],
  '₹': ['INR'],
  '₩': ['KRW'],
  '₫': ['VND'],
  '₺': ['TRY'],
  '₪': ['ILS'],
  '¥': ['JPY', 'CNY'],
  '￥': ['JPY', 'CNY'],
  円: ['JPY'],
  kr: ['SEK', 'NOK', 'DKK'],
  zł: ['PLN'],
  Kč: ['CZK'],
}
// Not every ISO code: "TOP 10" and "ALL 3" would read as money.
const CODES =
  'USD|EUR|GBP|CHF|JPY|CNY|INR|CAD|AUD|NZD|SEK|NOK|DKK|PLN|CZK|HUF|RON|BRL|MXN|KRW|SGD|HKD|ZAR|ILS|AED|KWD'

const SIGN = `(?:US|CA|AU|NZ|HK|[CASR])?\\$|[€£₹₩₫₺₪¥￥円]|(?<!\\p{L})(?:${CODES}|kr|zł|Kč)(?!\\p{L})`
const NUMBER =
  "\\d{1,2}(?:,\\d{2})+,\\d{3}(?!\\d)(?:\\.\\d{1,2}(?!\\d))?|\\d{1,3}(?:[.,'’\\s]\\d{3})+(?!\\d)(?:[.,]\\d{1,2}(?!\\d))?|\\d+(?:[.,]\\d+)?"
const WHOLE = '(?:[.,][-–—]{1,2})?' // "12,-"
const AMOUNT = new RegExp(
  `(?<before>${SIGN})\\s?(?<a>${NUMBER})(?![.,]?\\d)${WHOLE}|(?<![\\d.,])(?<b>${NUMBER})${WHOLE}\\s?(?<after>${SIGN})`,
  'gu',
)

const OLD_PRICE =
  /(?<!\p{L})(?:was|were|before|regular(?: price)?|original(?:ly)?(?: price)?|list(?: price)?|rrp|msrp|uvp|statt|vorher|avant|antes|instead of|compare at)[\s:]*$/iu
const SAVING_BEFORE = /(?<!\p{L})(?:(?:you )?save|saving|(?:sie )?sparen)[\s:]*$/iu
const SAVING_AFTER = /^\s*(?:off|discount|rabatt)(?!\p{L})/iu
// All that may stand beside a full price. Deposits, instalments, unit prices, delivery, coupons and
// member prices have too many names to list, so any other word makes the text unusable.
const PLAIN = [
  /\b(?:incl(?:\.|uding|udes)?|inc\.?|inkl\.?) (?:vat|tax(?:es)?|gst|mwst|ust|btw|moms)\b/giu,
  /\b(?:vat|tax(?:es)?|gst) (?:incl(?:\.|uded)?|inc)(?!\p{L})/giu,
  /\b(?:iva incluido|iva inclusa|ttc)\b/giu,
  /[-–−]?\d{1,2}\s?%/gu,
  /(?<!\p{L})(?:our|current|special|regular|sale|price|now|only|just|off|discount|preis|jetzt|nur|aktueller|prix|actuel|precio|actual|prezzo|attuale|prijs|pris|cena)(?!\p{L})/giu,
]

/** Words that say an amount is only a part of the price, or has a condition. */
const PARTIAL =
  /(?<!\p{L})(?:per|deposit|down ?payment|instal?lments?|payments?|financ\w*|month(?:ly|s)?|weekly|\/ ?(?:mo|wk|yr)|trade-? ?in|coupon|voucher|promo code|bundle|each|members?(?:hip)?|subscri\w*|rent(?:al)?|lease|leasing|hire|bid|ex(?:cl)?\.? ?(?:vat|tax)|anzahlung|raten?|monatlich|monat|mtl|miete|gutschein|abo|acompte|mensuel\w*|mois|abonnement|cuotas?|mes|mese|rat[ea])(?!\p{L})/iu
const LEADS_TO_PRICE =
  /(?<!\p{L})(?:from|starting at|as low as|up to|ab|dès|desde|vanaf|från|fra|od|\+|plus)\s*:?\s*(?=$|[\d\p{Sc}]|\p{L}{2,3}\s?\d)/imu
const MAX_PRICE_TEXT = 200

export function isPartialPrice(context: string): boolean {
  return PARTIAL.test(context) || LEADS_TO_PRICE.test(context)
}

/** Whether a line of text states any amount of money. */
export function hasAmount(line: string): boolean {
  return line.search(AMOUNT) >= 0
}

export function isCurrency(code: string): boolean {
  return KNOWN.has(code)
}

const digitsOf = new Map<string, number>()

export function minorDigits(currency: string): number {
  let digits = digitsOf.get(currency)
  if (digits === undefined) {
    const format = new Intl.NumberFormat('en', { style: 'currency', currency })
    digits = format.resolvedOptions().maximumFractionDigits ?? 2
    digitsOf.set(currency, digits)
  }
  return digits
}

function toMinor(whole: string, fraction: string, currency: string): number | null {
  const digits = minorDigits(currency)
  // "1234.00" yen is fine. "12.34" yen is some other number.
  if (digits === 0 && Number(fraction) !== 0) return null
  const minor = Math.round(Number(`${whole}.${fraction || '0'}`) * 10 ** digits)
  return minor > 0 && Number.isSafeInteger(minor) ? minor : null
}

/** A number as a person writes it, where a dot can mark thousands or decimals. */
function parseWritten(raw: string, currency: string): number | null {
  const number = raw.replace(/[\s'’]/g, '')
  const last = Math.max(number.lastIndexOf('.'), number.lastIndexOf(','))
  if (last < 0) return toMinor(number, '', currency)
  const whole = number.slice(0, last).replace(/[.,]/g, '')
  const fraction = number.slice(last + 1)
  if (fraction.length <= 2) return toMinor(whole, fraction, currency)
  // "1.234" is a thousand in most currencies, but one and a bit in Kuwaiti dinars.
  if (fraction.length !== 3 || whole.startsWith('0') || minorDigits(currency) === 3) return null
  return toMinor(whole + fraction, '', currency)
}

/** A number from markup meant for machines: a dot marks decimals, but some shops write it their way. */
export function parseAmount(raw: string | number, currency: string): number | null {
  const text = String(raw)
    .slice(0, 5 * MAX_PRICE_TEXT + 1)
    .trim()
  const [, whole, fraction = ''] = text.match(/^(\d+)(?:\.(\d+))?$/) ?? []
  if (!whole) return parsePrice(text, currency)?.priceMinor ?? null
  // "1.234" could be either, whatever the standard says.
  if (fraction.length === 3 && minorDigits(currency) !== 3) return null
  return toMinor(whole, fraction, currency)
}

/**
 * The full price that a short text states, or null if the text says anything it does not understand.
 * Two amounts are only understood when one is marked as the old price or as a saving.
 */
export function parsePrice(text: string, currency: string | null = null): Price | null {
  if (text.length > 5 * MAX_PRICE_TEXT) return null
  const input = text.replace(/\s+/g, ' ').trim()
  if (input.length > MAX_PRICE_TEXT) return null

  if (currency && /^[\d.,'’ ]+$/.test(input)) {
    if (!new RegExp(`^(?:${NUMBER})$`).test(input)) return null
    const priceMinor = parseWritten(input, currency)
    return priceMinor === null ? null : { priceMinor, currency }
  }

  const found: (Price & { regular: boolean })[] = []
  let words = ''
  let end = 0
  for (const match of input.matchAll(AMOUNT)) {
    const { before, a, b, after } = match.groups ?? {}
    const lead = input.slice(end, match.index)
    end = match.index + match[0].length
    words += ` ${lead.replace(OLD_PRICE, '').replace(SAVING_BEFORE, '')}`
    // "Regular price" is also what themes call the price of something that is not on sale.
    const regular = /regular price[\s:]*$/i.test(lead)
    if (
      (OLD_PRICE.test(lead) && !regular) ||
      SAVING_BEFORE.test(lead) ||
      SAVING_AFTER.test(input.slice(end))
    )
      continue

    const sign = before ?? after ?? ''
    const meanings = SIGNS[sign] ?? [sign]
    const code = currency ?? (meanings.length === 1 ? meanings[0] : undefined)
    if (!code || !meanings.includes(code)) return null
    const priceMinor = parseWritten(a ?? b ?? '', code)
    if (priceMinor === null) return null
    found.push({ priceMinor, currency: code, regular })
  }
  words += ` ${input.slice(end)}`
  const current = found.some((price) => !price.regular)
    ? found.filter((price) => !price.regular)
    : found
  const [first] = current
  if (!first) return null
  const { priceMinor, currency: code } = first
  if (current.some((price) => price.priceMinor !== priceMinor || price.currency !== code))
    return null
  words = words.replaceAll(code, ' ')
  for (const phrase of PLAIN) words = words.replace(phrase, ' ')
  return /^[\s.,:;()|–—-]*$/.test(words) ? { priceMinor, currency: code } : null
}

export function formatPrice({ priceMinor, currency }: Price): string {
  const digits = minorDigits(currency)
  return `${currency} ${(priceMinor / 10 ** digits).toFixed(digits)}`
}
