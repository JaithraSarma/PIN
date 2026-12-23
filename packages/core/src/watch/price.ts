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

const OPEN_ENDED =
  /(?<!\p{L})(?:from|starting at|starts at|as low as|up to|ab|à partir de|dès|desde|a partir de|a partire da|vanaf|från|fra|od)(?!\p{L})|\/\s?(?:mo|month|week|year|yr|monat|mois|mes|kg|l|100)\b|\bper (?:month|week|year)\b|\bpro monat\b|\b(?:ex|excl|exkl|zzgl)\b\.?/iu
const OLD_PRICE =
  /(?<!\p{L})(?:was|were|before|regular(?: price)?|original(?:ly)?(?: price)?|list(?: price)?|rrp|msrp|uvp|statt|vorher|avant|antes|instead of|compare at)[\s:]*$/iu
const SAVING_BEFORE = /(?<!\p{L})(?:save|saving|you save|spare|sparen)[\s:]*$/iu
const SAVING_AFTER = /^\s*(?:off|discount|rabatt)(?!\p{L})/iu
const RANGE = /^\s*(?:-|–|—|to|bis|à)\s*$/iu

export function isCurrency(code: string): boolean {
  return KNOWN.has(code)
}

export function minorDigits(currency: string): number {
  const format = new Intl.NumberFormat('en', { style: 'currency', currency })
  return format.resolvedOptions().maximumFractionDigits ?? 2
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
  const text = String(raw).trim()
  const [, whole, fraction = ''] = text.match(/^(\d+)(?:\.(\d+))?$/) ?? []
  if (!whole) return parsePrice(text, currency)?.priceMinor ?? null
  // "1.234" could be either, whatever the standard says.
  if (fraction.length === 3 && minorDigits(currency) !== 3) return null
  return toMinor(whole, fraction, currency)
}

/**
 * The one price that a short text states, or null if it states none, a range, a "from" price or a
 * price per month. Of a sale price and an original price, this is the sale price.
 */
export function parsePrice(text: string, currency: string | null = null): Price | null {
  // Page text is not trusted to be short.
  const input = text.slice(0, 200).replace(/\s+/g, ' ').trim()
  if (OPEN_ENDED.test(input)) return null

  if (currency && /^[\d.,'’ ]+$/.test(input)) {
    if (!new RegExp(`^(?:${NUMBER})$`).test(input)) return null
    const priceMinor = parseWritten(input, currency)
    return priceMinor === null ? null : { priceMinor, currency }
  }

  const found: (Price & { old: boolean })[] = []
  let end: number | null = null
  for (const match of input.matchAll(AMOUNT)) {
    const { before, a, b, after } = match.groups ?? {}
    const lead = input.slice(end ?? 0, match.index)
    if (end !== null && RANGE.test(lead)) return null
    end = match.index + match[0].length
    if (SAVING_BEFORE.test(lead) || SAVING_AFTER.test(input.slice(end))) continue

    const sign = before ?? after ?? ''
    const meanings = SIGNS[sign] ?? [sign]
    const code = currency ?? (meanings.length === 1 ? meanings[0] : undefined)
    if (!code || !meanings.includes(code)) return null
    const priceMinor = parseWritten(a ?? b ?? '', code)
    if (priceMinor === null) return null
    found.push({ priceMinor, currency: code, old: OLD_PRICE.test(lead) })
  }

  const current = found.some((price) => !price.old) ? found.filter((price) => !price.old) : found
  const amounts = [...new Set(current.map((price) => price.priceMinor))]
  const [first] = current
  if (!first || amounts.length > 2 || current.some((price) => price.currency !== first.currency)) {
    return null
  }
  return { priceMinor: Math.min(...amounts), currency: first.currency }
}

export function formatPrice({ priceMinor, currency }: Price): string {
  const digits = minorDigits(currency)
  return `${currency} ${(priceMinor / 10 ** digits).toFixed(digits)}`
}
