import { type PinDb, updatePin } from '@pin/core/db'
import type { WatchKind } from '@pin/core/types'
import { armWatch, fetchPage, NOTIFICATION_TEXT, runDueWatches } from '@pin/core/watch/background'
import { browser } from 'wxt/browser'
import type { Result } from '../../utils/messages'
import { pinPage } from '../../utils/pin-page'
import { getSetting, setSetting, type WatchRequest } from '../../utils/settings'
import { sitePattern } from '../../utils/sites'

/** Brings back a worker that was stopped while it armed a watch. */
export const ARMING_ALARM = 'arming'
const PERMISSION_WAIT_MS = 10 * 60_000
const NOTIFICATION_PREFIX = 'watch:'

let arming: Promise<void> = Promise.resolve()

/** Null removes the request. Does nothing when the user has replaced or cancelled it. */
function changeRequest(
  db: PinDb,
  pinId: string,
  id: string,
  change: Partial<WatchRequest> | null,
): Promise<void> {
  return db.transaction('rw', db.settings, async () => {
    const requests = { ...(await getSetting(db, 'watchRequests')) }
    const request = requests[pinId]
    if (request?.id !== id) return
    if (change) requests[pinId] = { ...request, ...change }
    else delete requests[pinId]
    await setSetting(db, 'watchRequests', requests)
  })
}

export async function requestWatch(
  db: PinDb,
  pinId: string,
  kind: WatchKind,
  dropPercent: number | null,
): Promise<Result> {
  const stored = await db.transaction('rw', db.pins, db.settings, async () => {
    const pin = await db.pins.get(pinId)
    if (!pin) return false
    const request: WatchRequest = {
      id: crypto.randomUUID(),
      kind,
      dropPercent,
      previousWatchId: pin.watch?.id ?? null,
      requestedAt: Date.now(),
      failure: null,
    }
    const others = await getSetting(db, 'watchRequests')
    await setSetting(db, 'watchRequests', { ...others, [pinId]: request })
    return true
  })
  if (!stored) return { ok: false, reason: 'This pin no longer exists.' }
  return finishWatch(db, pinId)
}

/** Ok also means that the request is still waiting for permission. */
export async function finishWatch(db: PinDb, pinId: string): Promise<Result> {
  await armRequested(db)
  const failure = (await getSetting(db, 'watchRequests'))?.[pinId]?.failure
  return failure ? { ok: false, reason: failure } : { ok: true }
}

/** Arms every confirmed watch that has its permission. Safe to call at any time. */
export function armRequested(db: PinDb): Promise<void> {
  const run = async () => {
    const requests = Object.entries((await getSetting(db, 'watchRequests')) ?? {})
    const open = requests.filter(([, request]) => request.failure === null)
    if (open.length === 0) return
    await browser.alarms.create(ARMING_ALARM, { delayInMinutes: 1 })
    for (const [pinId, request] of open) await arm(db, pinId, request)
    await browser.alarms.clear(ARMING_ALARM)
  }
  // One at a time, or two events could arm the same watch twice.
  arming = arming.then(run, run)
  return arming
}

async function arm(db: PinDb, pinId: string, request: WatchRequest): Promise<void> {
  const pin = await db.pins.get(pinId)
  // Arming finished but the worker stopped before it could say so. Doing it again would be a re-arm
  // that nobody asked for, and so a second notification.
  if (!pin || (pin.watch?.id ?? null) !== request.previousWatchId) {
    return changeRequest(db, pinId, request.id, null)
  }

  if (request.kind !== 'event') {
    if (!(await browser.permissions.contains({ origins: [sitePattern(pin.url)] }))) {
      const isOver = Date.now() - request.requestedAt > PERMISSION_WAIT_MS
      return isOver ? changeRequest(db, pinId, request.id, null) : undefined
    }
    if (!navigator.onLine) {
      const failure = 'You are offline. Try again when you are connected.'
      return changeRequest(db, pinId, request.id, { failure })
    }
  }

  const result = await armWatch(pin, request.kind, {
    db,
    fetchPage,
    deviceId: await getDeviceId(db),
    now: Date.now(),
    dropPercent: request.dropPercent ?? undefined,
  })
  if (!result.ok) return changeRequest(db, pinId, request.id, { failure: result.reason })

  await db.transaction('rw', db.pins, db.outbox, db.checks, db.settings, async () => {
    const latest = (await getSetting(db, 'watchRequests'))?.[pinId]
    if (latest?.id === request.id) return changeRequest(db, pinId, request.id, null)
    // Cancelled or replaced while the page was loading.
    const current = await db.pins.get(pinId)
    if (current?.watch?.id !== result.pin.watch?.id) return
    await updatePin(db, pinId, { watch: null })
    await db.checks.delete(pinId)
    if (latest) await changeRequest(db, pinId, latest.id, { previousWatchId: null })
  })
}

export async function dropRequest(db: PinDb, pinId: string): Promise<void> {
  const request = (await getSetting(db, 'watchRequests'))?.[pinId]
  if (request) await changeRequest(db, pinId, request.id, null)
}

export function cancelWatch(db: PinDb, pinId: string): Promise<void> {
  return db.transaction('rw', db.pins, db.outbox, db.checks, db.settings, async () => {
    await dropRequest(db, pinId)
    if ((await db.pins.get(pinId))?.watch) await updatePin(db, pinId, { watch: null })
    await db.checks.delete(pinId)
  })
}

function getDeviceId(db: PinDb): Promise<string> {
  return db.transaction('rw', db.settings, async () => {
    const known = await getSetting(db, 'deviceId')
    if (known) return known
    const deviceId = crypto.randomUUID()
    await setSetting(db, 'deviceId', deviceId)
    return deviceId
  })
}

/** A failed fetch uses up the check of that day, so it waits for a connection. */
export async function checkWatches(db: PinDb): Promise<void> {
  if (!navigator.onLine) return
  await runDueWatches({ db, fetchPage, notify, now: Date.now })
}

async function notify(pinId: string): Promise<void> {
  await browser.notifications.create(NOTIFICATION_PREFIX + pinId, {
    type: 'basic',
    iconUrl: browser.runtime.getURL('/icon-128.png'),
    title: 'Pin',
    message: NOTIFICATION_TEXT,
  })
}

export async function openFromNotification(notificationId: string): Promise<void> {
  if (!notificationId.startsWith(NOTIFICATION_PREFIX)) return
  await browser.notifications.clear(notificationId)
  await browser.tabs.create({ url: pinPage(notificationId.slice(NOTIFICATION_PREFIX.length)) })
}
