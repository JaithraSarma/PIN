import { deletePin, type PinDb } from '@pin/core/db'
import type { Result } from '../../utils/messages'
import { labelVisit } from './capture-log'
import { noteOrphanShare, retireShares } from './cloud'
import { cancelWatch } from './watches'

const STILL_SHARED =
  'The pin is deleted. Its public page is still up and will be removed at the next sync.'

/** Finished on this device before the server is asked, so a stopped worker cannot leave the pin. */
export async function removePin(db: PinDb, pinId: string): Promise<Result> {
  await labelVisit(db, pinId, 'ignore')
  await cancelWatch(db, pinId)
  const shareId = (await db.pins.get(pinId))?.shareId
  // The only way to find the public page, and it goes with the pin.
  if (shareId) await noteOrphanShare(db, shareId)
  await deletePin(db, pinId)
  if (!shareId || (await retireShares(db, shareId))) return { ok: true }
  return { ok: true, notice: STILL_SHARED }
}
