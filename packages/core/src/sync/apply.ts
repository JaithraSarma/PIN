import Dexie from 'dexie'
import { hashUrl, type PinDb } from '../db.ts'
import type { Pin } from '../types.ts'
import { collapsePins, mergePin } from './merge.ts'

/** A decrypted row. A null pin is a deletion. */
export interface Change {
  id: string
  updatedAt: number
  pin: Pin | null
}

async function bury(db: PinDb, pinId: string, updatedAt: number): Promise<void> {
  await db.pins.delete(pinId)
  await db.checks.delete(pinId)
  await db.tombstones.put({ pinId, updatedAt })
  await db.outbox.put({ pinId, updatedAt, deleted: true })
}

async function applyPin(db: PinDb, remote: Pin): Promise<void> {
  const tombstone = await db.tombstones.get(remote.id)
  if (tombstone) {
    // Deletion is final. Someone edited the pin without knowing, so delete it above their edit.
    await bury(db, remote.id, Math.max(tombstone.updatedAt, remote.updatedAt + 1))
    return
  }

  const local = await db.pins.get(remote.id)
  let pin = local ? mergePin(local, remote) : remote
  const twin = await db.pins.get({ url: pin.url })
  if (twin && twin.id !== pin.id) {
    const { keep, drop } = collapsePins(twin, pin)
    const check = await db.checks.get(drop.id)
    // Before the survivor is stored, because the URL index is unique.
    await bury(db, drop.id, drop.updatedAt + 1)
    if (check && check.watchId === keep.watch?.id) {
      await db.checks.put({ ...check, pinId: keep.id })
    }
    pin = keep
  }

  await db.pins.put(pin)
  if (pin === remote) await db.outbox.delete(pin.id)
  else await db.outbox.put({ pinId: pin.id, updatedAt: pin.updatedAt, deleted: false })
}

/**
 * Takes in changes from the server. Unlike the functions in db.ts it queues a pin for upload only
 * when the outcome differs from what the server has. Run it inside a transaction.
 */
export async function applyChanges(db: PinDb, changes: Change[]): Promise<void> {
  // Deletions first. A page deleted and pinned again must not be merged into the deleted pin.
  const dismissed: string[] = []
  for (const { id, updatedAt, pin } of changes) {
    if (pin) continue
    const local = await db.pins.get(id)
    const tombstone = await db.tombstones.get(id)
    if (local?.source === 'auto') dismissed.push(local.url)
    await bury(db, id, Math.max(updatedAt, tombstone?.updatedAt ?? 0))
    await db.outbox.delete(id)
  }
  for (const { pin } of changes) if (pin) await applyPin(db, pin)

  for (const url of dismissed) {
    // Still pinned means it was only merged into another pin.
    if (await db.pins.get({ url })) continue
    await db.dismissed.put({ urlHash: await Dexie.waitFor(hashUrl(url)) })
  }
}
