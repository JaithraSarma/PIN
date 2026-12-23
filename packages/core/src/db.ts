import Dexie, { type EntityTable } from 'dexie'
import type { Check, Pin } from './types.ts'

export interface OutboxEntry {
  pinId: string
  updatedAt: number
  deleted: boolean
}

export interface Tombstone {
  pinId: string
  updatedAt: number
}

export interface Visits {
  urlHash: string
  times: number[]
}

export interface CaptureLogEntry {
  id: number
  features: number[]
  score: number
  label: 'save' | 'ignore' | null
}

export interface Setting {
  key: string
  value: unknown
}

export class PinDb extends Dexie {
  pins!: EntityTable<Pin, 'id'>
  outbox!: EntityTable<OutboxEntry, 'pinId'>
  checks!: EntityTable<Check, 'pinId'>
  tombstones!: EntityTable<Tombstone, 'pinId'>
  visits!: EntityTable<Visits, 'urlHash'>
  dismissed!: EntityTable<{ urlHash: string }, 'urlHash'>
  captureLog!: EntityTable<CaptureLogEntry, 'id'>
  settings!: EntityTable<Setting, 'key'>

  constructor(name = 'pin') {
    super(name)
    this.version(1).stores({
      pins: 'id, &url, hostname, pinnedAt',
      outbox: 'pinId',
      checks: 'pinId',
      tombstones: 'pinId',
      visits: 'urlHash',
      dismissed: 'urlHash',
      captureLog: '++id',
      settings: 'key',
    })
  }
}

/** Emptied rather than deleted, because open pages are connected to the database. */
export async function emptyDatabase(db: PinDb): Promise<void> {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((table) => table.clear())))
}

export class TombstonedPinError extends Error {
  override name = 'TombstonedPinError'
  constructor(id: string) {
    super(`Pin ${id} was deleted and cannot be saved again`)
  }
}

/**
 * Fields that identify a pin. A different URL is a different pin. Sync keeps the pin that was made
 * later when two share a URL, so `pinnedAt` must never change either.
 */
type Fixed = 'id' | 'url' | 'hostname' | 'pinnedAt' | 'updatedAt'

// Always moves forward, so an edit wins over the version it replaced even if the clock went back.
function nextUpdatedAt(previous: Pin | undefined): number {
  return Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1)
}

export async function hashUrl(url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * If the URL is already pinned, that pin takes the new content but keeps its identity, its watch,
 * its share link and, unless a new one is given, its selection. Returns the pin as stored.
 */
export function savePin(db: PinDb, pin: Omit<Pin, 'updatedAt'>): Promise<Pin> {
  return db.transaction('rw', db.pins, db.outbox, db.tombstones, async () => {
    if (await db.tombstones.get(pin.id)) throw new TombstonedPinError(pin.id)
    const sameUrl = await db.pins.get({ url: pin.url })
    const existing = sameUrl ?? (await db.pins.get(pin.id))
    const saved: Pin = {
      ...pin,
      pinnedAt: existing?.pinnedAt ?? pin.pinnedAt,
      updatedAt: nextUpdatedAt(existing),
    }
    if (sameUrl && sameUrl.id !== pin.id) {
      saved.id = sameUrl.id
      saved.watch = sameUrl.watch
      saved.shareId = sameUrl.shareId
      saved.selection = pin.selection ?? sameUrl.selection
    }
    await db.pins.put(saved)
    await db.outbox.put({ pinId: saved.id, updatedAt: saved.updatedAt, deleted: false })
    return saved
  })
}

/** Returns null when the pin no longer exists, which is normal for work finishing in the background. */
export function updatePin(
  db: PinDb,
  id: string,
  changes: Partial<Omit<Pin, Fixed>>,
): Promise<Pin | null> {
  return db.transaction('rw', db.pins, db.outbox, async () => {
    const existing = await db.pins.get(id)
    if (!existing) return null
    const updated: Pin = { ...existing, ...changes, updatedAt: nextUpdatedAt(existing) }
    await db.pins.put(updated)
    await db.outbox.put({ pinId: id, updatedAt: updated.updatedAt, deleted: false })
    return updated
  })
}

export async function deletePin(db: PinDb, id: string): Promise<void> {
  const found = await db.pins.get(id)
  if (!found) return
  // Hashed first: IndexedDB commits a transaction that waits on anything but itself.
  const urlHash = await hashUrl(found.url)
  await db.transaction(
    'rw',
    [db.pins, db.outbox, db.checks, db.tombstones, db.dismissed],
    async () => {
      const pin = await db.pins.get(id)
      if (!pin) return
      const updatedAt = nextUpdatedAt(pin)
      await db.pins.delete(id)
      await db.checks.delete(id)
      await db.tombstones.put({ pinId: id, updatedAt })
      await db.outbox.put({ pinId: id, updatedAt, deleted: true })
      if (pin.source === 'auto') await db.dismissed.put({ urlHash })
    },
  )
}
