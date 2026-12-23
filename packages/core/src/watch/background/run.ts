import { type PinDb, updatePin } from '../../db.ts'
import type { Check, Pin, Product, Watch } from '../../types.ts'
import { DAY, evaluateWatch, isReadable } from '../evaluate.ts'
import { readProduct } from '../product.ts'
import { type FetchPage, parsePage } from './fetch-page.ts'

const MAX_CHECKS_PER_RUN = 10
const MAX_JITTER_MS = 2 * 60 * 60 * 1000
const FAILURES_UNTIL_UNREACHABLE = 14

/** The whole text of the notification. It never says what changed: others may see the screen. */
export const NOTIFICATION_TEXT = 'Something you watched changed.'

interface RunOptions {
  db: PinDb
  fetchPage: FetchPage
  /** Gets only the id, so no pin content can end up in the notification. */
  notify: (pinId: string) => void | Promise<void>
  /** Read again for every check, because a run can take minutes. */
  now: () => number
  /** Offline, only events are checked. A failed fetch would use up the check of that day. */
  isOnline?: () => boolean
}

type ArmedPin = Pin & { watch: Watch }

/** Never less than a day away. The jitter keeps shops from seeing a pattern, or one burst. */
export function nextDailyCheck(now: number): number {
  return now + DAY + Math.floor(Math.random() * MAX_JITTER_MS)
}

/** The pin, if this check's watch is still the armed one. A check exists only on the device that armed it. */
async function readArmed(db: PinDb, check: Check): Promise<ArmedPin | null> {
  const pin = await db.pins.get(check.pinId)
  if (pin?.watch?.id !== check.watchId || pin.watch.state !== 'armed') return null
  return { ...pin, watch: pin.watch }
}

/** Books the next check before this one starts, so a second run finds nothing due. */
function claim(db: PinDb, due: Check, now: number, isOnline: boolean): Promise<ArmedPin | null> {
  return db.transaction('rw', db.pins, db.checks, async () => {
    const check = await db.checks.get(due.pinId)
    if (!check || check.watchId !== due.watchId || check.nextCheckAt > now) return null
    const pin = await readArmed(db, check)
    const isOver = pin?.watch.eventAt != null && pin.watch.eventAt <= now
    if (!pin || isOver) {
      await db.checks.delete(check.pinId)
      return null
    }
    if (!isOnline && pin.watch.kind !== 'event') return null
    await db.checks.put({ ...check, nextCheckAt: nextDailyCheck(now) })
    return pin
  })
}

/** Returns false when the watch was fired, replaced or removed while the page was loading. */
function fire(db: PinDb, check: Check, fired: Watch): Promise<boolean> {
  return db.transaction('rw', db.pins, db.outbox, db.checks, async () => {
    if (!(await readArmed(db, check))) return false
    await updatePin(db, check.pinId, { watch: fired })
    await db.checks.delete(check.pinId)
    return true
  })
}

async function recordResult(db: PinDb, { pinId, watchId }: Check, readable: boolean) {
  await db.checks
    .where({ pinId })
    .and((check) => check.watchId === watchId)
    .modify((check) => {
      check.failures = readable ? 0 : check.failures + 1
      check.unreachable = check.failures >= FAILURES_UNTIL_UNREACHABLE
    })
}

/** Null unless the page still describes the same offer in the same kind of markup. */
async function observe(
  pin: Pin,
  check: Check,
  fetchPage: FetchPage,
  now: number,
): Promise<Product | null> {
  try {
    const page = await fetchPage(pin.url)
    const reading = readProduct(parsePage(page.html), page.url, now)
    const isComparable = reading?.source === check.source && reading?.offerKey === check.offerKey
    return isComparable ? (reading?.product ?? null) : null
  } catch (error) {
    // Counted as a failure by the caller, and shown once there are enough of them.
    console.warn('Watched page could not be read', error)
    return null
  }
}

/** Safe to call at any time, also while another run is going. */
export async function runDueWatches({
  db,
  fetchPage,
  notify,
  now,
  isOnline = () => true,
}: RunOptions): Promise<void> {
  const checks = await db.checks.toArray()
  const startedAt = now()
  const due = checks
    .filter((check) => check.nextCheckAt <= startedAt)
    .sort((a, b) => a.nextCheckAt - b.nextCheckAt)

  let started = 0
  for (const check of due) {
    if (started === MAX_CHECKS_PER_RUN) return
    const pin = await claim(db, check, now(), isOnline())
    if (!pin) continue
    started++

    const isEvent = pin.watch.kind === 'event'
    const observed = isEvent ? null : await observe(pin, check, fetchPage, now())
    const verdict = evaluateWatch(pin.watch, observed, now())
    if (!verdict.changed) {
      await recordResult(db, check, isEvent || isReadable(pin.watch, observed))
      continue
    }
    // Stored first: if the browser stops here the ping is lost, which is better than sent twice.
    if (!(await fire(db, check, verdict.watch))) continue
    try {
      await notify(pin.id)
    } catch (error) {
      console.error('Notification could not be shown', error)
    }
  }
}
