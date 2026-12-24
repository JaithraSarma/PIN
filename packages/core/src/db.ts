import Dexie, { type EntityTable } from 'dexie'
import { collapse, selections, toSelected } from './selections.ts'
import { type Check, MAX_TEXT_CHARS, type Pin } from './types.ts'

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

/**
 * Fields that identify a pin. A different URL is a different pin. Sync keeps the pin that was made
 * later when two share a URL, and prefers one that was not `restored`, so neither may change.
 */
type Fixed = 'id' | 'url' | 'hostname' | 'pinnedAt' | 'updatedAt' | 'restored'

// Always moves forward, so an edit wins over the version it replaced even if the clock went back.
function nextUpdatedAt(previous: Pin | undefined): number {
  return Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1)
}

export async function hashUrl(url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export class SelectionsTooLongError extends Error {
  override name = 'SelectionsTooLongError'
}

/**
 * If the URL is already pinned, that pin takes the new content but keeps its identity, its watch,
 * its share link and its selections, to which a new one is added. Returns the pin as stored. Throws
 * a SelectionsTooLongError, and changes nothing, when there is no room for the new selection.
 */
export function savePin(db: PinDb, pin: Omit<Pin, 'updatedAt'>): Promise<Pin> {
  return db.transaction('rw', db.pins, db.outbox, db.tombstones, async () => {
    if (await db.tombstones.get(pin.id)) {
      throw new Error(`Pin ${pin.id} was deleted and cannot be saved again`)
    }
    const sameUrl = await db.pins.get({ url: pin.url })
    const existing = sameUrl ?? (await db.pins.get(pin.id))
    const before = existing ? selections(existing) : []
    const selected = existing ? selections(pin, existing) : selections(pin)
    // Two merged pins can be over the limit already. That is no reason to refuse anything else.
    if (selected.length > before.length && selected.join('').length > MAX_TEXT_CHARS) {
      throw new SelectionsTooLongError()
    }
    const saved: Pin = {
      // For fields that a newer version added. All others are in `pin`.
      ...existing,
      ...pin,
      ...toSelected(selected),
      pinnedAt: existing?.pinnedAt ?? pin.pinnedAt,
      updatedAt: nextUpdatedAt(existing),
    }
    if (sameUrl && sameUrl.id !== pin.id) {
      saved.id = sameUrl.id
      saved.watch = sameUrl.watch
      saved.shareId = sameUrl.shareId
    }
    await db.pins.put(saved)
    await db.outbox.put({ pinId: saved.id, updatedAt: saved.updatedAt, deleted: false })
    return saved
  })
}

/**
 * Stores a pin from an export. How old its content is cannot be known, so its `updatedAt` counts from
 * 1 and is below that of any pin made or edited on a device. Sync then prefers every other copy.
 */
export async function restorePin(db: PinDb, pin: Omit<Pin, 'updatedAt'>): Promise<void> {
  const restored: Pin = {
    ...pin,
    // A later edit gets the time of day, which has to be above this.
    pinnedAt: Math.min(pin.pinnedAt, Date.now()),
    updatedAt: 1,
    restored: true,
  }
  await db.transaction('rw', db.pins, db.outbox, async () => {
    await db.pins.add(restored)
    await db.outbox.put({ pinId: pin.id, updatedAt: 1, deleted: false })
  })
}

type Changes = Partial<Omit<Pin, Fixed>>

/** For what the user does. Returns null when the pin no longer exists. */
export function updatePin(db: PinDb, id: string, changes: Changes): Promise<Pin | null> {
  return changePin(db, id, changes, nextUpdatedAt)
}

/** Removes one text that the user selected. Returns null when the pin no longer exists. */
export function removeSelection(db: PinDb, id: string, text: string): Promise<Pin | null> {
  return db.transaction('rw', db.pins, db.outbox, async () => {
    const pin = await db.pins.get(id)
    if (!pin) return null
    const before = selections(pin)
    const left = before.filter((each) => collapse(each) !== collapse(text))
    if (left.length === before.length) return pin
    // The vectors still describe the text that goes.
    return updatePin(db, id, { ...toSelected(left), vectors: null })
  })
}

/**
 * For what Pin works out by itself, such as a title or vectors. A new version of the pin, but never
 * a newer one than an edit on another device, which would lose what the user did there.
 */
export function improvePin(db: PinDb, id: string, changes: Changes): Promise<Pin | null> {
  return changePin(db, id, changes, (previous) => previous.updatedAt + 1)
}

function changePin(
  db: PinDb,
  id: string,
  changes: Changes,
  next: (previous: Pin) => number,
): Promise<Pin | null> {
  return db.transaction('rw', db.pins, db.outbox, async () => {
    const existing = await db.pins.get(id)
    if (!existing) return null
    const updated: Pin = { ...existing, ...changes, updatedAt: next(existing) }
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
