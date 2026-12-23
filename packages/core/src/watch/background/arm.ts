import { type PinDb, updatePin } from '../../db.ts'
import type { Check, Pin, Watch, WatchKind } from '../../types.ts'
import { DAY, DEFAULT_DROP_PERCENT, isSameProduct } from '../evaluate.ts'
import { type Reading, readProduct } from '../product.ts'
import { type FetchPage, parsePage } from './fetch-page.ts'
import { nextDailyCheck } from './run.ts'

export type ArmResult = { ok: true; pin: Pin } | { ok: false; reason: string }

interface ArmOptions {
  db: PinDb
  fetchPage: FetchPage
  deviceId: string
  now: number
  dropPercent?: number
  /** Asked in the transaction that arms, so its own changes are stored with the watch or not at all. */
  confirm?: () => Promise<boolean>
}

const GONE = 'This pin no longer exists.'
const CANCELLED = 'This watch was cancelled.'

/**
 * Takes the baseline from the signed-out page, which is all that later checks will see. A member
 * price from the open tab would look like a drop or hide one.
 */
async function readBaseline(
  pin: Pin,
  kind: 'price' | 'availability',
  fetchPage: FetchPage,
  now: number,
): Promise<Reading | string> {
  let reading: Reading | null
  try {
    const page = await fetchPage(pin.url)
    reading = readProduct(parsePage(page.html), page.url, now)
  } catch (error) {
    console.warn('Page could not be read for a watch', error)
    return 'This site does not let Pin check the page in the background.'
  }
  if (!reading) return 'This page does not state its product in a way that Pin can check.'
  const { product } = reading
  if (pin.product && !isSameProduct(pin.product, product)) {
    return 'Pin could not find this product on the signed-out page.'
  }
  if (kind === 'price' && product.priceMinor === null) {
    return 'Pin could not find one clear price on the signed-out page.'
  }
  if (kind === 'availability' && product.inStock !== false) {
    return product.inStock
      ? 'This is in stock now.'
      : 'Pin could not tell from the signed-out page whether this is in stock.'
  }
  return reading
}

export async function armWatch(
  pin: Pin,
  kind: WatchKind,
  { db, fetchPage, deviceId, now, dropPercent = DEFAULT_DROP_PERCENT, confirm }: ArmOptions,
): Promise<ArmResult> {
  let reading: Reading | null = null
  let nextCheckAt = nextDailyCheck(now)
  if (kind === 'event') {
    if (pin.eventAt === null) return { ok: false, reason: 'Pin found no event date on this page.' }
    if (pin.eventAt - now <= DAY) {
      return { ok: false, reason: 'This event is less than a day away, or over.' }
    }
    nextCheckAt = pin.eventAt - DAY
  } else {
    const read = await readBaseline(pin, kind, fetchPage, now)
    if (typeof read === 'string') return { ok: false, reason: read }
    reading = read
  }

  const watch: Watch = {
    id: crypto.randomUUID(),
    kind,
    deviceId,
    armedAt: now,
    baseline: reading?.product ?? null,
    dropPercent,
    eventAt: kind === 'event' ? pin.eventAt : null,
    state: 'armed',
    firedAt: null,
    change: null,
  }
  const check: Check = {
    pinId: pin.id,
    watchId: watch.id,
    nextCheckAt,
    failures: 0,
    unreachable: false,
    ...(reading && { source: reading.source, offerKey: reading.offerKey }),
  }
  const tables = [db.pins, db.outbox, db.checks, db.settings]
  return db.transaction('rw', tables, async (): Promise<ArmResult> => {
    if (confirm && !(await confirm())) return { ok: false, reason: CANCELLED }
    const armed = await updatePin(db, pin.id, { watch })
    if (!armed) return { ok: false, reason: GONE }
    await db.checks.put(check)
    return { ok: true, pin: armed }
  })
}
