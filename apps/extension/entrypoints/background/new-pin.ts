import type { PinDb } from '@pin/core/db'
import { cleanUrl, isPrivatePage } from '@pin/core/privacy'
import { structureLocally } from '@pin/core/structure'
import type { PageExtract, Pin } from '@pin/core/types'
import { suggestWatch } from '@pin/core/watch'
import { getSetting } from '../../utils/settings'

/** A pin that is complete without any network. pending.ts improves on it. */
export async function newPin(
  db: PinDb,
  page: PageExtract,
  given: Pick<Pin, 'source' | 'selection' | 'why'>,
): Promise<Omit<Pin, 'updatedAt'>> {
  const url = cleanUrl(page.url)
  // Someone may pin their bank statement on purpose. That is no reason to send it to Groq.
  const useGroq = Boolean(await getSetting(db, 'groqKey')) && !isPrivatePage(url)
  return {
    id: crypto.randomUUID(),
    url,
    hostname: new URL(url).hostname,
    ...structureLocally(page),
    text: page.text,
    ...given,
    pinnedAt: Date.now(),
    structured: useGroq ? 'pending' : 'local',
    product: page.product,
    eventAt: page.eventAt,
    suggestedWatch: suggestWatch(page),
    watch: null,
    shareId: null,
    vectors: null,
  }
}
