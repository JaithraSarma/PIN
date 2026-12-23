import type { PinDb } from '@pin/core/db'
import { site } from '@pin/ui/format'
import { Settings, type SettingsActions } from '@pin/ui/settings'
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import * as client from '../../utils/client'
import { getSetting, readStatus } from '../../utils/settings'

const supabaseUrl: string | undefined = import.meta.env.WXT_SUPABASE_URL
const webUrl: string | undefined = import.meta.env.WXT_WEB_URL

/** The sites that this device asks for a page, for the list of what leaves it. */
async function readWatchedSites(db: PinDb): Promise<string[]> {
  const deviceId = await getSetting(db, 'deviceId')
  const watched = await db.pins
    .filter(
      ({ watch }) =>
        watch?.state === 'armed' && watch.kind !== 'event' && watch.deviceId === deviceId,
    )
    .toArray()
  return [...new Set(watched.map(site))].sort()
}

export function App({ db }: { db: PinDb }) {
  const status = useLiveQuery(() => readStatus(db), [db])
  const pinCount = useLiveQuery(() => db.pins.count(), [db])
  const watchedSites = useLiveQuery(() => readWatchedSites(db), [db])
  const actions = useMemo<SettingsActions>(
    () => ({
      ...client,
      listShares: async () => {
        const result = await client.listShares()
        if (!result.ok) return result
        const shares = result.shares.map((share) => ({
          ...share,
          url: webUrl ? new URL(`/s/${share.id}`, webUrl).href : null,
        }))
        return { ok: true, shares }
      },
      importPins: (file) => client.importPins(db, file),
      exportPins: () => client.exportPins(db),
    }),
    [db],
  )
  if (!status || pinCount === undefined || !watchedSites) return null
  return (
    <Settings
      {...status}
      pinCount={pinCount}
      watchedSites={watchedSites}
      syncHost={supabaseUrl ? new URL(supabaseUrl).hostname : null}
      actions={actions}
    />
  )
}
