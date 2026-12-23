import { PinDb } from '@pin/core/db'
import type { Pin } from '@pin/core/types'
import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { noteOpened, pinActiveTab } from '../../utils/client'
import { pinIdFromHash } from '../../utils/pin-page'
import { readStatus } from '../../utils/settings'

const db = new PinDb()
// Set when a notification opened this page.
const onlyPinId = pinIdFromHash(location.hash)

function matches(pin: Pin, query: string): boolean {
  return [pin.title, pin.hostname, pin.summary, pin.selection ?? '', pin.text].some((field) =>
    field.toLowerCase().includes(query),
  )
}

export function App() {
  const [query, setQuery] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const status = useLiveQuery(() => readStatus(db))
  const pins = useLiveQuery(() => db.pins.orderBy('pinnedAt').reverse().toArray())
  const needle = query.trim().toLowerCase()
  const shown = pins?.filter((pin) => (onlyPinId ? pin.id === onlyPinId : matches(pin, needle)))

  async function pin() {
    setBusy(true)
    const result = await pinActiveTab()
    setMessage(result.ok ? 'Pinned.' : result.reason)
    setBusy(false)
  }

  return (
    <main className="flex w-96 flex-col gap-3 p-4 text-sm">
      <button type="button" className="border p-2" onClick={pin} disabled={busy}>
        Pin this page
      </button>
      <p role="status">{message ?? status?.lastPin?.reason}</p>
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
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="block"
              onClick={() => noteOpened(item.id)}
            >
              <span className="block underline">{item.title}</span>
              <span className="block">{item.hostname}</span>
              {item.watch?.change && <span className="block">{item.watch.change}</span>}
            </a>
          </li>
        ))}
      </ul>
    </main>
  )
}
