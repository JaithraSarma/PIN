import type { PinDb } from '@pin/core/db'
import type { Result } from '../../utils/messages'
import { labelVisit } from './capture-log'
import { deletePinAndPage } from './cloud'
import { cancelWatch } from './watches'

export async function removePin(db: PinDb, pinId: string): Promise<Result> {
  await labelVisit(db, pinId, 'ignore')
  await cancelWatch(db, pinId)
  return deletePinAndPage(db, pinId)
}
