import { hashUrl, type PinDb } from '@pin/core/db'
import type { Pin } from '@pin/core/types'
import { getSetting, setSetting } from '../../utils/settings'

const MAX_ROWS = 2_000
export const WEEK = 7 * 24 * 60 * 60 * 1000

/** One row per visit. Later reports about the same visit replace it. */
export function logVisit(
  db: PinDb,
  visit: { viewId: number; features: number[]; score: number },
  linkedTo: string,
): Promise<void> {
  const { viewId: id, features, score } = visit
  return db.transaction('rw', db.captureLog, db.settings, async () => {
    const label = (await db.captureLog.get(id))?.label ?? null
    await db.captureLog.put({ id, features, score, label })
    const links = await getSetting(db, 'captureLinks')
    await setSetting(db, 'captureLinks', { ...links, [linkedTo]: { row: id, at: Date.now() } })
  })
}

export async function labelVisit(
  db: PinDb,
  linkedTo: string,
  label: 'save' | 'ignore',
): Promise<void> {
  const link = (await getSetting(db, 'captureLinks'))?.[linkedTo]
  if (link) await db.captureLog.update(link.row, { label })
}

/** The user wanted this page, whether Pin had passed over it or saved it already. */
export async function labelHandPinned(db: PinDb, pin: Pin): Promise<void> {
  const keys = [pin.id, await hashUrl(pin.url)]
  for (const key of keys) await labelVisit(db, key, 'save')
  await db.transaction('rw', db.settings, async () => {
    const links = { ...(await getSetting(db, 'captureLinks')) }
    // From here on it is an ordinary pin. Deleting it says nothing about the scorer.
    for (const key of keys) delete links[key]
    await setSetting(db, 'captureLinks', links)
  })
}

/** Drops visits older than a week, the oldest log rows, and links that lead nowhere. */
export async function tidyCapture(db: PinDb, now: number): Promise<void> {
  await db.transaction('rw', db.visits, db.captureLog, db.settings, db.pins, async () => {
    await db.visits.toCollection().modify((visit, ref) => {
      visit.times = visit.times.filter((time) => time > now - WEEK)
      if (visit.times.length === 0) delete (ref as { value?: unknown }).value
    })
    const old = await db.captureLog.orderBy(':id').reverse().offset(MAX_ROWS).primaryKeys()
    await db.captureLog.bulkDelete(old)

    const links = Object.entries((await getSetting(db, 'captureLinks')) ?? {})
    const rows = new Set(await db.captureLog.toCollection().primaryKeys())
    const pins = new Set(await db.pins.toCollection().primaryKeys())
    const useful = links.filter(
      ([key, { row, at }]) => rows.has(row) && (pins.has(key) || at > now - WEEK),
    )
    if (useful.length < links.length) {
      await setSetting(db, 'captureLinks', Object.fromEntries(useful))
    }
  })
}
