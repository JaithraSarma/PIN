'use client'
import type { Cloud, Result } from '@pin/core/cloud'
import { deletePin, type PinDb, removeSelection, updatePin } from '@pin/core/db'
import { Recall } from '@pin/ui/recall'
import type { Sharing } from '@pin/ui/share-section'
import { SyncSection, type SyncState } from '@pin/ui/sync-section'
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import type { CloudConfig } from '../lib/config'
import { type Device, OnDevice, useStatus } from '../lib/device'
import { embedQuery } from '../lib/embed-query'

const SETTINGS = '/settings'
const NOTHING = {}

export function RecallPage({ config }: { config: CloudConfig | null }) {
  return (
    <OnDevice config={config} waiting={<Waiting />}>
      {(device) => <App {...device} />}
    </OnDevice>
  )
}

/** The band of the search, so that nothing jumps when the pins are there. */
function Waiting() {
  return (
    <>
      <header className="cloth">
        <div className="page axis pt-3 pb-2">
          <h1 className="side wordmark">Pin</h1>
          <div className="query-field h-[34px]" />
        </div>
      </header>
      <noscript>
        <div className="page axis pt-5">
          <p>Pin needs JavaScript, because your pins are in this browser and not on a server.</p>
        </div>
      </noscript>
    </>
  )
}

function toActions(db: PinDb, cloud: Cloud | null) {
  return {
    deletePin: async (pinId: string): Promise<Result> => {
      if (cloud) return cloud.deletePin(pinId)
      await deletePin(db, pinId)
      return { ok: true }
    },
    removeSelection: async (pinId: string, text: string): Promise<Result> => {
      await removeSelection(db, pinId, text)
      return { ok: true }
    },
    watch: {
      arm: async () =>
        ({ ok: false, reason: 'Watches are started in the browser extension.' }) as const,
      cancel: async (pinId: string) => {
        await updatePin(db, pinId, { watch: null })
        return { ok: true } as const
      },
    },
    embed: async (query: string) => {
      // Without vectors to compare with, the model would be downloaded for nothing.
      const usesModel = await db.pins.filter(({ vectors }) => vectors !== null).first()
      return usesModel ? embedQuery(query) : null
    },
  }
}

function toSharing(cloud: Cloud | null, state: SyncState['state']): Sharing | null {
  if (!cloud) return null
  if (state === 'signed-out') return { state }
  return { state: 'ready', share: cloud.share, unshare: cloud.unshare }
}

function App({ db, cloud }: Device) {
  const pins = useLiveQuery(() => db.pins.orderBy('pinnedAt').reverse().toArray(), [db])
  const status = useStatus({ db, cloud })
  const state = status?.sync.state ?? 'signed-out'
  const sharing = useMemo(() => toSharing(cloud, state), [cloud, state])
  const actions = useMemo(() => toActions(db, cloud), [db, cloud])
  if (!pins || !status) return <Waiting />

  return (
    <Recall
      pins={pins}
      embed={actions.embed}
      settingsUrl={SETTINGS}
      deviceId={null}
      checks={[]}
      watchRequests={NOTHING}
      watchActions={actions.watch}
      sharing={sharing}
      isSynced={state === 'synced' || state === 'failed'}
      groq="no-key"
      onOpen={() => {}}
      deletePin={actions.deletePin}
      removeSelection={actions.removeSelection}
      empty={<Empty cloud={cloud} sync={status.sync} email={status.email} />}
    >
      {pins.length > 0 && <Stopped state={state} email={status.email} />}
    </Recall>
  )
}

/** Signing in happens right here, because it is the one thing to do in a new browser. */
function Empty({
  cloud,
  sync,
  email,
}: {
  cloud: Cloud | null
  sync: SyncState
  email: string | null
}) {
  if (!cloud) {
    return (
      <div className="max-w-[60ch]">
        <h2 className="text-[17px] font-bold">No pins in this browser</h2>
        <p className="mt-1">
          This copy of Pin is not set up for sync. To bring your pins here, export them in the Pin
          extension and <a href={`${SETTINGS}#export`}>import the file</a>.
        </p>
      </div>
    )
  }
  const isConnected = sync.state === 'synced' || sync.state === 'failed'
  return (
    <div className="max-w-[60ch]">
      <h2 className="text-[17px] font-bold">
        {isConnected ? 'No pins yet' : 'Bring your pins to this browser'}
      </h2>
      <p className="mt-1 mb-4">
        {isConnected
          ? 'Pin a page with the extension on your computer. After its next sync, it is here too.'
          : 'Pages are pinned with the Pin extension on a computer. Turn on sync there, then use the same address and passphrase here.'}
      </p>
      <SyncSection sync={sync} email={email} actions={{ ...cloud, syncNow: cloud.sync }} />
    </div>
  )
}

const STOPPED: Partial<Record<SyncState['state'], string>> = {
  'signed-out': 'You were signed out, so these pins are not updated.',
  locked: 'Sync is locked, so these pins are not updated.',
  'no-vault': 'Sync has not started, so these pins are only here.',
}

/** The address goes when someone signs out on purpose, and then this is no news. */
function Stopped({ state, email }: { state: SyncState['state']; email: string | null }) {
  const text = email && STOPPED[state]
  if (!text) return null
  return (
    <div className="page axis pt-3">
      <p>
        {text} <a href={`${SETTINGS}#sync`}>{state === 'signed-out' ? 'Sign in' : 'Open sync'}</a>
      </p>
    </div>
  )
}
