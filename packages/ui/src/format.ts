import type { Pin, Product, Watch, WatchKind } from '@pin/core/types'

const DAY = 24 * 60 * 60 * 1000

function format(at: number, options: Intl.DateTimeFormatOptions): string {
  return new Date(at).toLocaleString('en-GB', options)
}

/** "Today", "Yesterday", "12 Dec" or, in another year, "12 Dec 2025". */
export function day(at: number, now = Date.now()): string {
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  if (at >= midnight && at < midnight + DAY) return 'Today'
  if (at >= midnight - DAY && at < midnight) return 'Yesterday'
  const year = new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric'
  return format(at, { day: 'numeric', month: 'short', year })
}

/** For the middle of a sentence: "at 14:02", "tomorrow at 14:02", "12 Dec at 14:02". */
export function moment(at: number, now = Date.now()): string {
  const time = `at ${format(at, { hour: '2-digit', minute: '2-digit' })}`
  const name = day(at, now)
  if (name === 'Today') return time
  if (name === 'Yesterday') return `yesterday ${time}`
  return day(at - DAY, now) === 'Today' ? `tomorrow ${time}` : `${name} ${time}`
}

export function site(pin: Pick<Pin, 'hostname'>): string {
  return pin.hostname.replace(/^www\./, '')
}

export function price(product: Product | null): string | null {
  if (!product || product.priceMinor === null || !product.currency) return null
  const money = new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: product.currency,
    currencyDisplay: 'code',
  })
  const digits = money.resolvedOptions().maximumFractionDigits ?? 2
  return money.format(product.priceMinor / 10 ** digits)
}

export const WATCHING: Record<WatchKind, string> = {
  price: 'Watching the price',
  availability: 'Watching the stock',
  event: 'Watching the date',
}

/** A date watch has nothing left to say after that, whether it pinged or not. */
export function hasStarted({ kind, eventAt }: Watch): boolean {
  return kind === 'event' && eventAt !== null && eventAt <= Date.now()
}
