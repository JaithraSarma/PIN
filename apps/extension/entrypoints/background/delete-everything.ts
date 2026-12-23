import { emptyDatabase, type PinDb } from '@pin/core/db'
import { browser } from 'wxt/browser'
import { withdrawConsent } from '../../utils/consent'
import type { Result } from '../../utils/messages'
import { applyCapture } from './capture'
import { deleteCloudCopy } from './cloud'

/** The cloud first: without the session on this device its copy could no longer be deleted. */
export async function deleteEverything(db: PinDb, alsoCloud: boolean): Promise<Result> {
  if (alsoCloud) {
    const result = await deleteCloudCopy(db)
    if (!result.ok) return result
  }
  await emptyDatabase(db)
  await applyCapture(db)
  const { origins = [] } = await browser.permissions.getAll()
  const required = browser.runtime.getManifest().host_permissions ?? []
  const optional = origins.filter((origin) => !required.includes(origin))
  if (optional.length > 0) await browser.permissions.remove({ origins: optional })
  await withdrawConsent()
  return { ok: true }
}
