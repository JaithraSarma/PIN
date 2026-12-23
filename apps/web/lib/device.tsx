'use client'
import { type Cloud, type CloudSettings, createCloud } from '@pin/core/cloud'
import { PinDb } from '@pin/core/db'
import { ErrorBoundary } from '@pin/ui/error-boundary'
import { useLiveQuery } from 'dexie-react-hooks'
import { type ReactNode, Suspense, use, useEffect, useSyncExternalStore } from 'react'
import type { CloudConfig } from './config'

const EVERY_MS = 5 * 60_000
const LOOK_MS = 30_000
const AFTER_CHANGE_MS = 2_000

/** What this browser holds, and its connection to the cloud if there is one. */
export interface Device {
  db: PinDb
  cloud: Cloud | null
}

let device: (Device & { opening: Promise<unknown> }) | null = null

function getDevice(config: CloudConfig | null) {
  if (!device) {
    const db = new PinDb()
    const cloud = config && createCloud(db, { ...config, webUrl: location.origin })
    // Live queries say nothing when the database does not open, so the page waits for it.
    device = { db, cloud, opening: db.open() }
  }
  return device
}

const subscribe = () => () => {}

interface Props {
  config: CloudConfig | null
  children: (device: Device) => ReactNode
}

/** Renders its children in the browser only, because the server has nothing to show. */
export function OnDevice({
  waiting,
  ...props
}: Props & { /** Shown until the database is open. */ waiting: ReactNode }) {
  const isBrowser = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  )
  if (!isBrowser) return waiting
  return (
    <ErrorBoundary>
      <Suspense fallback={waiting}>
        <Opened {...props} />
      </Suspense>
    </ErrorBoundary>
  )
}

function Opened({ config, children }: Props) {
  const { db, cloud, opening } = getDevice(config)
  use(opening)
  useEffect(() => (cloud ? keepSynced(db, cloud) : undefined), [db, cloud])
  return children({ db, cloud })
}

/** Syncs now, shortly after a change, and every few minutes while the page is visible. */
function keepSynced(db: PinDb, cloud: Cloud): () => void {
  let soon: ReturnType<typeof setTimeout> | undefined

  async function syncIfDue(isUrgent: boolean) {
    if (document.hidden || !navigator.onLine) return
    const { sync } = await readStatus(db, cloud)
    if (sync.state === 'signed-out' || sync.state === 'unavailable') return
    const dueAt = sync.state === 'failed' ? sync.retryAt : sync.at + EVERY_MS
    if (isUrgent || Date.now() >= dueAt) await cloud.sync()
  }
  const look = () => syncIfDue(false)
  const connected = () => syncIfDue(true)
  const changed = () => {
    clearTimeout(soon)
    soon = setTimeout(connected, AFTER_CHANGE_MS)
  }

  connected()
  const timer = setInterval(look, LOOK_MS)
  document.addEventListener('visibilitychange', look)
  addEventListener('online', connected)
  db.outbox.hook('creating', changed)
  db.outbox.hook('updating', changed)
  return () => {
    clearTimeout(soon)
    clearInterval(timer)
    document.removeEventListener('visibilitychange', look)
    removeEventListener('online', connected)
    db.outbox.hook('creating').unsubscribe(changed)
    db.outbox.hook('updating').unsubscribe(changed)
  }
}

async function readStatus(db: PinDb, cloud: Cloud | null) {
  const rows = await db.settings.bulkGet(['syncStatus', 'syncEmail', 'sharesToDelete'])
  const [status, email, shares] = rows.map((row) => row?.value) as [
    // The web app never asks for consent, so it cannot be missing.
    Exclude<CloudSettings['syncStatus'], { state: 'no-consent' }>?,
    string?,
    string[]?,
  ]
  return {
    sync: cloud
      ? (status ?? { state: 'signed-out' as const, at: 0 })
      : { state: 'unavailable' as const },
    email: email ?? null,
    /** Public pages of deleted pins that are still up. */
    sharesToDelete: shares?.length ?? 0,
  }
}

/** Undefined while it is being read. */
export function useStatus({ db, cloud }: Device) {
  return useLiveQuery(() => readStatus(db, cloud), [db, cloud])
}
