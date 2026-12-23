'use client'
import { downloadBackup, importFile } from '@pin/core/backup'
import type { Cloud, Result } from '@pin/core/cloud'
import { emptyDatabase, type PinDb } from '@pin/core/db'
import { DataLinks } from '@pin/ui/data-links'
import { PublicPages, Section, YourData } from '@pin/ui/settings'
import { SyncSection } from '@pin/ui/sync-section'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useMemo } from 'react'
import type { CloudConfig } from '../../lib/config'
import { type Device, OnDevice, useStatus } from '../../lib/device'
import { WebLeaves } from './web-leaves'

export function SettingsPage({ config }: { config: CloudConfig | null }) {
  return (
    <>
      <header className="cloth">
        <div className="page axis tight pt-4 pb-4">
          <a href="/" className="side wordmark" aria-label="Pin, back to your pins">
            Pin
          </a>
          <h1 className="text-[20px] leading-8 font-bold">Settings</h1>
        </div>
      </header>
      <OnDevice config={config} waiting={<main className="min-h-dvh" />}>
        {(device) => <App {...device} syncHost={config && new URL(config.supabaseUrl).hostname} />}
      </OnDevice>
      <DataLinks settingsUrl="" inSettings />
    </>
  )
}

/** The cloud first: without the session in this browser its copy could no longer be deleted. */
async function deleteEverything(
  db: PinDb,
  cloud: Cloud | null,
  where: 'everywhere' | 'this-device',
): Promise<Result> {
  const mayHaveCopy = cloud !== null && !(await db.settings.get('syncEmail'))
  if (cloud) {
    const result = await (where === 'everywhere' ? cloud.deleteCloudCopy() : cloud.signOut())
    if (!result.ok) return result
  }
  await emptyDatabase(db)
  if (where === 'this-device' || !mayHaveCopy) return { ok: true }
  return {
    ok: true,
    notice:
      'Everything in this browser is deleted. If you have an account, sign in to delete its cloud copy too.',
  }
}

function toActions(db: PinDb, cloud: Cloud | null) {
  return {
    data: {
      exportPins: () => downloadBackup(db),
      importPins: async (file: File) => {
        const result = await importFile(db, file)
        // They may have no other copy, so the browser is asked not to clean them up.
        if (result.ok) await navigator.storage?.persist()
        return result
      },
      deleteEverything: (where: 'everywhere' | 'this-device') => deleteEverything(db, cloud, where),
    },
    cloud: cloud && {
      ...cloud,
      syncNow: cloud.sync,
      listShares: async () => {
        const result = await cloud.listShares()
        if (!result.ok) return result
        const shares = result.shares.map((share) => ({ ...share, url: `/s/${share.id}` }))
        return { ok: true as const, shares }
      },
    },
  }
}

function App({ db, cloud, syncHost }: Device & { syncHost: string | null }) {
  const pinCount = useLiveQuery(() => db.pins.count(), [db])
  const status = useStatus({ db, cloud })
  const actions = useMemo(() => toActions(db, cloud), [db, cloud])
  const isReady = status !== undefined && pinCount !== undefined

  // The sections are not there yet when the browser looks for the one in the address.
  useEffect(() => {
    if (isReady && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
  }, [isReady])

  if (!isReady) return <main className="min-h-dvh" />
  const { sync, email, sharesToDelete } = status
  const isSignedIn = sync.state !== 'unavailable' && sync.state !== 'signed-out'
  return (
    <main className="page flex flex-col gap-9 pt-7">
      <YourData pinCount={pinCount} sync={sync} actions={actions.data} isWebApp />
      <Section id="sync" label="Sync">
        {actions.cloud ? (
          <SyncSection sync={sync} email={email} actions={actions.cloud} />
        ) : (
          <p>
            This copy of Pin is not set up for sync. Whoever runs it can add a Supabase project.
            Until then, move your pins with export and import.
          </p>
        )}
      </Section>
      {actions.cloud && isSignedIn && (
        <Section id="public" label="Public pages">
          <PublicPages sharesToDelete={sharesToDelete} actions={actions.cloud} />
        </Section>
      )}
      <Section id="leaves" label="What leaves your device">
        <WebLeaves syncHost={syncHost} isSignedIn={isSignedIn} />
      </Section>
    </main>
  )
}
