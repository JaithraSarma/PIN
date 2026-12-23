export interface Price {
  priceMinor: number
  currency: string
}

const KNOWN = new Set(Intl.supportedValuesOf('currency'))
const MAX_AMOUNT_CHARS = 50
const NUMBER =
  "\\d{1,2}(?:,\\d{2})+,\\d{3}(?:\\.\\d{1,2})?|\\d{1,3}(?:[.,'’ ]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d+)?"
// The optional dash is that of "12,-".
const WRITTEN = new RegExp(`^(\\D{0,4}?) ?(${NUMBER})(?:[.,][-–—]{1,2})? ?(\\D{0,4})$`)

export function isCurrency(code: string): boolean {
  return KNOWN.has(code)
}

interface Format {
  digits: number
  /** What a shop may write beside the number. */
  signs: Set<string>
}

const formats = new Map<string, Format>()

function formatOf(currency: string): Format {
  let format = formats.get(currency)
  if (!format) {
    const style = { style: 'currency', currency, currencyDisplay: 'narrowSymbol' } as const
    const local = new Intl.NumberFormat('en', style)
    const sign = local.formatToParts(0).find((part) => part.type === 'currency')?.value
    format = {
      digits: local.resolvedOptions().maximumFractionDigits ?? 2,
      signs: new Set(['', currency, sign ?? '']),
    }
    formats.set(currency, format)
  }
  return format
}

function toMinor(whole: string, fraction: string, currency: string): number | null {
  const { digits } = formatOf(currency)
  // "1234.00" yen is fine. "12.34" yen is some other number.
  if (digits === 0 && Number(fraction) !== 0) return null
  const minor = Math.round(Number(`${whole}.${fraction || '0'}`) * 10 ** digits)
  return minor > 0 && Number.isSafeInteger(minor) ? minor : null
}

/** A number as a person writes it, where a dot can mark thousands or decimals. */
function parseWritten(raw: string, currency: string): number | null {
  const number = raw.replace(/[ '’]/g, '')
  const last = Math.max(number.lastIndexOf('.'), number.lastIndexOf(','))
  if (last < 0) return toMinor(number, '', currency)
  const whole = number.slice(0, last).replace(/[.,]/g, '')
  const fraction = number.slice(last + 1)
  if (fraction.length <= 2) return toMinor(whole, fraction, currency)
  // "1.234" is a thousand in most currencies, but one and a bit in Kuwaiti dinars.
  if (fraction.length !== 3 || whole.startsWith('0') || formatOf(currency).digits === 3) return null
  return toMinor(whole + fraction, '', currency)
}

/**
 * A number from markup meant for machines: a dot marks decimals, but some shops write it their way.
 * Null if the text says anything besides one amount in this currency.
 */
export function parseAmount(raw: string | number, currency: string): number | null {
  const text = String(raw)
    .slice(0, 5 * MAX_AMOUNT_CHARS)
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length > MAX_AMOUNT_CHARS) return null
  const [, whole, fraction = ''] = text.match(/^(\d+)(?:\.(\d+))?$/) ?? []
  if (whole) {
    // "1.234" could be either, whatever the standard says.
    if (fraction.length === 3 && formatOf(currency).digits !== 3) return null
    return toMinor(whole, fraction, currency)
  }
  const [, before = '', number, after = ''] = text.match(WRITTEN) ?? []
  const { signs } = formatOf(currency)
  return number && signs.has(before) && signs.has(after) ? parseWritten(number, currency) : null
}

export function formatPrice({ priceMinor, currency }: Price): string {
  const { digits } = formatOf(currency)
  return `${currency} ${(priceMinor / 10 ** digits).toFixed(digits)}`
}
