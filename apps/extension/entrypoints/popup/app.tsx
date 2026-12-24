import type { PinDb } from '@pin/core/db'
import { moment } from '@pin/ui/format'
import { Recall } from '@pin/ui/recall'
import type { Sharing } from '@pin/ui/share-section'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo, useState } from 'react'
import {
  armWatch,
  cancelWatch,
  deletePin,
  embedQuery,
  highlightActiveTab,
  noteOpened,
  pinActiveTab,
  removeSelection,
  sharePin,
  unsharePin,
} from '../../utils/client'
import { pinIdFromHash } from '../../utils/pin-page'
import { getSetting, type LastPin, readStatus, type Status } from '../../utils/settings'

const SETTINGS = '/options.html'
const HOUR = 60 * 60 * 1000
const watchActions = { arm: armWatch, cancel: cancelWatch }

function toSharing(sync: Status['sync']): Sharing | null {
  if (sync.state === 'unavailable') return null
  if (sync.state === 'signed-out') return { state: 'signed-out' }
  return { state: 'ready', share: sharePin, unshare: unsharePin }
}

export function App({ db }: { db: PinDb }) {
  const pins = useLiveQuery(() => db.pins.orderBy('pinnedAt').reverse().toArray(), [db])
  const checks = useLiveQuery(() => db.checks.toArray(), [db])
  const status = useLiveQuery(() => readStatus(db), [db])
  const deviceId = useLiveQuery(async () => (await getSetting(db, 'deviceId')) ?? '', [db])
  const syncState = status?.sync
  const sharing = useMemo(() => (syncState ? toSharing(syncState) : null), [syncState])
  useEffect(() => {
    void highlightActiveTab()
  }, [])
  if (!pins || !checks || !status || deviceId === undefined) return null

  return (
    <Recall
      pins={pins}
      embed={embedQuery}
      settingsUrl={SETTINGS}
      firstPinId={pinIdFromHash(location.hash)}
      deviceId={deviceId}
      checks={checks}
      watchRequests={status.watchRequests}
      watchActions={watchActions}
      sharing={sharing}
      isSynced={syncState?.state === 'synced' || syncState?.state === 'failed'}
      groq={status.groq}
      onOpen={noteOpened}
      deletePin={deletePin}
      removeSelection={removeSelection}
      empty={
        <div>
          <h2 className="font-semibold">No pins yet.</h2>
          <p className="mt-1">
            Open a page worth keeping and pin it here, or right-click it and choose "Pin this page".
            To keep a passage, select it first. You can keep several from one page.
          </p>
          <p className="mt-2">
            <a href="/onboarding.html" target="_blank" rel="noopener">
              Let Pin save pages by itself
            </a>
          </p>
        </div>
      }
    >
      <PinThisPage lastPin={status.lastPin} />
    </Recall>
  )
}

/** The context menu has no window to answer in, so its last result is shown here. */
function describe({ ok, reason, at }: LastPin): string | null {
  if (Date.now() - at > HOUR) return null
  return ok ? `Pinned ${moment(at)}.` : `Not pinned ${moment(at)}. ${reason}`
}

function PinThisPage({ lastPin }: { lastPin: LastPin | null }) {
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function pin() {
    if (busy) return
    setBusy(true)
    setMessage('')
    const result = await pinActiveTab()
    setMessage(result.ok ? (result.notice ?? 'Pinned.') : result.reason)
    setBusy(false)
  }

  return (
    <div className="page axis pt-3">
      <div>
        <button type="button" className="button main-action" onClick={pin} aria-disabled={busy}>
          Pin this page
        </button>
        <p role="status" className="mt-1.5">
          {message ?? (lastPin && describe(lastPin))}
        </p>
      </div>
    </div>
  )
}
