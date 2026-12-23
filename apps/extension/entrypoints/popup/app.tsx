import { PinDb } from '@pin/core/db'
import type { Pin } from '@pin/core/types'
import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { browser } from 'wxt/browser'
import type { PinResult, PinTabMessage } from '../../utils/messages'

const db = new PinDb()

function matches(pin: Pin, query: string): boolean {
  return [pin.title, pin.hostname, pin.summary, pin.selection ?? '', pin.text].some((field) =>
    field.toLowerCase().includes(query),
  )
}

async function pinActiveTab(): Promise<PinResult> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  if (tab?.id === undefined) return { ok: false, reason: 'There is no page to pin.' }
  const message: PinTabMessage = { type: 'pin-tab', tabId: tab.id }
  return browser.runtime.sendMessage(message)
}

export function App() {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const pins = useLiveQuery(() => db.pins.orderBy('pinnedAt').reverse().toArray())
  const needle = query.trim().toLowerCase()
  const shown = pins?.filter((pin) => matches(pin, needle))

  async function pin() {
    setBusy(true)
    try {
      const result = await pinActiveTab()
      setStatus(result.ok ? 'Pinned.' : result.reason)
    } catch (error) {
      console.error('Pin request failed', error)
      setStatus('Pin did not respond. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex w-96 flex-col gap-3 p-4 text-sm">
      <button type="button" className="border p-2" onClick={pin} disabled={busy}>
        Pin this page
      </button>
      <p role="status">{status}</p>
      <input
        type="search"
        className="border p-2"
        aria-label="Search pins"
        placeholder="Search pins"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {pins?.length === 0 && <p>No pins yet.</p>}
      {pins && pins.length > 0 && shown?.length === 0 && <p>No pins match.</p>}
      <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto">
        {shown?.map((item) => (
          <li key={item.id}>
            <a href={item.url} target="_blank" rel="noreferrer" className="block">
              <span className="block underline">{item.title}</span>
              <span className="block">{item.hostname}</span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  )
}
