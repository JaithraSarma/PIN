import { z } from 'zod'
import { type PinDb, restorePin } from '../db.ts'
import { cleanUrl } from '../privacy/index.ts'
import { contentSchema, serializeContent } from '../sync/crypto.ts'
import { MAX_TEXT_CHARS } from '../types.ts'

const VERSION = 1
const fileSchema = z.object({ pin: z.literal(VERSION), pins: z.array(z.unknown()) })
const idSchema = z.object({ id: z.uuid() })
// Many times what Pin itself needs. A file may hold anything in fields that this version ignores.
const MAX_REST_CHARS = 100_000
function isTooLarge(pin: { selection: string | null; selectedTexts?: string[] }): boolean {
  const selectedTexts = pin.selectedTexts?.filter((text) => text !== pin.selection)
  const rest = { ...pin, text: '', selection: '', selectedTexts, vectors: null }
  return JSON.stringify(rest).length > MAX_REST_CHARS
}

/** All pins, and the scored visits that evals/capture can use. No keys, sessions or settings. */
export async function exportBackup(db: PinDb): Promise<string> {
  const pins = await db.pins.orderBy('pinnedAt').toArray()
  const captureLog = await db.captureLog.toArray()
  return JSON.stringify({
    pin: VERSION,
    exportedAt: new Date().toISOString(),
    pins: pins.map((pin) => ({ id: pin.id, ...serializeContent(pin) })),
    // The row ids are times of day, which are nobody else's business.
    captureLog: captureLog.map(({ features, score, label }, index) => ({
      id: `visit-${index + 1}`,
      features,
      score,
      label,
    })),
  })
}

export interface ImportCount {
  added: number
  /** Their page is pinned already. That pin stays as it is. */
  known: number
  invalid: number
}

/** All or nothing. Returns null when the file is not a backup from Pin. */
export async function importBackup(db: PinDb, json: string): Promise<ImportCount | null> {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    return null
  }
  const file = fileSchema.safeParse(data)
  if (!file.success) return null

  const count: ImportCount = { added: 0, known: 0, invalid: 0 }
  await db.transaction('rw', db.pins, db.outbox, db.tombstones, async () => {
    for (const entry of file.data.pins) {
      const id = idSchema.safeParse(entry).data?.id
      const pin = contentSchema.safeParse(entry).data
      if (!id || !pin || isTooLarge(pin)) {
        count.invalid++
        continue
      }
      const url = cleanUrl(pin.url)
      if (await db.pins.get({ url })) {
        count.known++
        continue
      }
      // Deletion is final for an id, so a pin that was deleted here comes back as a new one.
      const isTaken = (await db.tombstones.get(id)) || (await db.pins.get(id))
      await restorePin(db, {
        ...pin,
        id: isTaken ? crypto.randomUUID() : id,
        url,
        hostname: new URL(url).hostname,
        text: pin.text.slice(0, MAX_TEXT_CHARS),
        // It may have fired since the backup was made, and must not do so twice.
        watch: pin.watch?.state === 'armed' ? null : pin.watch,
        // It may be gone since. If it is still up, it is in the list of public pages.
        shareId: null,
      })
      count.added++
    }
  })
  return count
}
