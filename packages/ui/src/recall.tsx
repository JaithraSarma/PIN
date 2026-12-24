import type { SearchResult } from '@pin/core/search'
import type { GroqStatus } from '@pin/core/structure'
import type { Check, Pin } from '@pin/core/types'
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { DataLinks } from './data-links.tsx'
import { EVERYTHING, Filters, toFilters } from './filters.tsx'
import { PinDetail } from './pin-detail.tsx'
import { Entry } from './pin-entry.tsx'
import type { Sharing } from './share-section.tsx'
import type { Result } from './use-action.ts'
import { useOnline } from './use-online.ts'
import { type EmbedQuery, type Search, useSearch } from './use-search.ts'
import type { WatchActions, WatchFacts } from './watch-section.tsx'

const AT_ONCE = 60
const NONE: Pin[] = []

export interface RecallProps {
  /** Newest first. Undefined while they are being read. */
  pins: Pin[] | undefined
  /** Must stay the same function between renders and never reject. */
  embed: EmbedQuery
  settingsUrl: string
  /** Opens on this pin, for the page behind a notification. */
  firstPinId?: string | null
  /** Null where watches never run, such as the web app. */
  deviceId: string | null
  checks: Check[]
  watchRequests: Record<string, NonNullable<WatchFacts['request']>>
  watchActions: WatchActions
  sharing: Sharing | null
  /** Whether pins have a cloud copy that other devices follow. */
  isSynced?: boolean
  groq: GroqStatus
  onOpen: (pinId: string) => void
  deletePin: (pinId: string) => Promise<Result>
  /** Removes one of the texts that the user selected on the page. */
  removeSelection: (pinId: string, text: string) => Promise<Result>
  /** What to say when there are no pins. */
  empty: ReactNode
  /** Between the search and the list, such as the button that pins a page. */
  children?: ReactNode
}

/** Search, the list, and the page of one pin. */
export function Recall(props: RecallProps) {
  const { pins, onOpen, deletePin, removeSelection, settingsUrl } = props
  const [typed, setTyped] = useState('')
  const [choice, setChoice] = useState(EVERYTHING)
  const [limit, setLimit] = useState(AT_ONCE)
  const [shown, setShown] = useState<{ pinId: string; passage: string | null } | null>(
    props.firstPinId ? { pinId: props.firstPinId, passage: null } : null,
  )
  const [notice, setNotice] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<{ pin: Pin; isDone: boolean } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const returnTo = useRef<string | null>(null)
  const filters = useMemo(() => toFilters(choice), [choice])
  const { query, results, meaning } = useSearch(pins ?? NONE, typed, filters, props.embed)

  const onDetails = useCallback((pin: Pin, passage: string) => {
    returnTo.current = pin.id
    setNotice(null)
    setShown({ pinId: pin.id, passage })
  }, [])
  const remove = useCallback(
    async (pin: Pin): Promise<Result> => {
      const pressed = document.activeElement
      setDeleting({ pin, isDone: false })
      const result = await deletePin(pin.id)
      setDeleting((now) => {
        if (now?.pin.id !== pin.id) return now
        return result.ok ? { pin, isDone: true } : null
      })
      if (!result.ok) {
        setNotice(result.reason)
        return result
      }
      const done =
        pin.source === 'auto' ? 'Deleted. Pin will not save that page by itself again.' : 'Deleted.'
      setNotice(result.notice ?? done)
      // The button in the list goes with its pin. By now the user may be somewhere else.
      const { activeElement } = document
      if (activeElement === pressed || activeElement === document.body) input.current?.focus()
      return result
    },
    [deletePin],
  )
  const removeText = useCallback(
    async (pin: Pin, text: string): Promise<Result> => {
      const result = await removeSelection(pin.id, text)
      // What the search found may be that very text.
      if (result.ok) setShown((now) => (now?.pinId === pin.id ? { ...now, passage: null } : now))
      return result
    },
    [removeSelection],
  )
  const back = useCallback(() => {
    setNotice(null)
    setShown(null)
  }, [])

  const pin = shown && pins?.find(({ id }) => id === shown.pinId)
  // The pin goes at once. The answer can take half a minute when its public page has to go too.
  const isShownDeleted =
    shown !== null && shown.pinId === deleting?.pin.id && (deleting.isDone || (pins && !pin))
  useLayoutEffect(() => {
    if (!isShownDeleted) return
    returnTo.current = null
    setShown(null)
    if (deleting?.isDone) return
    setNotice(deleting?.pin.shareId ? 'Deleted. Its public page is being removed.' : 'Deleted.')
  }, [isShownDeleted, deleting])

  const isReady = pins !== undefined
  const isListShown = shown === null
  useEffect(() => {
    if (!isReady || !isListShown) return
    const link = returnTo.current && document.getElementById(`pin-${returnTo.current}`)
    if (link) link.focus()
    else input.current?.focus()
  }, [isReady, isListShown])

  if (!pins) return null

  const isSearching = query !== '' && pins.length > 0
  const isWeak = results[0]?.isWeak === true
  // While the model has not answered, nothing found means only that no words match.
  const isEmpty = pins.length > 0 && results.length === 0 && !(query && meaning === 'waiting')

  function search(text: string) {
    setTyped(text)
    setLimit(AT_ONCE)
    setNotice(null)
  }
  function filter(next: typeof choice) {
    setChoice(next)
    setLimit(AT_ONCE)
  }

  return (
    <>
      {shown && !pin && !isShownDeleted && <Missing onBack={back} />}
      {pin && (
        <Escapable onEscape={back}>
          <PinDetail
            key={pin.id}
            pin={pin}
            pins={pins}
            found={query && shown.passage ? { query, passage: shown.passage } : null}
            watch={{
              deviceId: props.deviceId,
              check: props.checks.find(({ pinId }) => pinId === pin.id) ?? null,
              request: props.watchRequests[pin.id] ?? null,
            }}
            watchActions={props.watchActions}
            sharing={props.sharing}
            isSynced={props.isSynced}
            titleProblem={
              pin.structured === 'pending' && props.groq !== 'no-key' && props.groq !== 'ready'
                ? props.groq
                : null
            }
            settingsUrl={settingsUrl}
            onBack={back}
            onOpen={onOpen}
            onShow={(pinId) => setShown({ pinId, passage: null })}
            onSearch={(name) => {
              returnTo.current = null
              search(name)
              setShown(null)
            }}
            onDelete={remove}
            onRemoveSelection={removeText}
          />
        </Escapable>
      )}
      {/* Kept while a pin is shown, so that going back finds everything as it was. */}
      <div hidden={!isListShown}>
        <ListKeys input={input} results={results} onDetails={onDetails}>
          <header className="cloth">
            <div className="page axis pt-3 pb-2">
              <h1 className="side wordmark">Pin</h1>
              <div className="query-field">
                <input
                  ref={input}
                  type="search"
                  className="query"
                  aria-label="Search your pins"
                  placeholder="What do you remember?"
                  autoComplete="off"
                  spellCheck={false}
                  value={typed}
                  onChange={(event) => search(event.target.value)}
                />
              </div>
              {pins.length > 0 && <Filters pins={pins} choice={choice} onChange={filter} />}
            </div>
          </header>
          <div hidden={isSearching}>{props.children}</div>
          <main>
            <div className="page axis" aria-live="polite">
              {notice && <p className="pt-3">{notice}</p>}
              {isWeak && <p className="pt-3">Nothing matches closely. These are the nearest:</p>}
              {isSearching && !isWeak && (
                <p className="sr-only">
                  {results.length} {results.length === 1 ? 'pin' : 'pins'} found
                </p>
              )}
              {isEmpty && (
                <p className="pt-4">
                  No pins match.{' '}
                  {choice === EVERYTHING
                    ? 'Try another word from the page, or the name of the site.'
                    : 'Your filters may leave it out.'}
                </p>
              )}
            </div>
            {isEmpty && choice !== EVERYTHING && (
              <div className="page axis pt-2">
                <div>
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      filter(EVERYTHING)
                      input.current?.focus()
                    }}
                  >
                    Remove the filters
                  </button>
                </div>
              </div>
            )}
            {pins.length === 0 && <div className="page axis pt-5">{props.empty}</div>}
            {results.length > 0 && (
              <ul aria-label="Pins" className="pt-2">
                {results.slice(0, limit).map((result) => (
                  <Entry
                    key={result.pin.id}
                    result={result}
                    query={query}
                    watchTrouble={watchTrouble(result.pin, props)}
                    onOpen={onOpen}
                    onDetails={onDetails}
                    onReject={remove}
                  />
                ))}
              </ul>
            )}
            {results.length > limit && (
              <div className="page axis pt-2">
                <div>
                  <button
                    type="button"
                    className="button"
                    onClick={() => setLimit(limit + AT_ONCE)}
                  >
                    Show {Math.min(AT_ONCE, results.length - limit)} more of {results.length}
                  </button>
                </div>
              </div>
            )}
            {/* Below the results, so that they do not move when it goes. */}
            {isSearching && (
              <SearchNote meaning={meaning} hasModel={pins.some(({ vectors }) => vectors)} />
            )}
          </main>
        </ListKeys>
      </div>
      <DataLinks settingsUrl={settingsUrl} />
    </>
  )
}

function watchTrouble(pin: Pin, { checks, watchRequests }: RecallProps) {
  if (watchRequests[pin.id]?.failure) return 'failed'
  const check = pin.watch && checks.find(({ watchId }) => watchId === pin.watch?.id)
  return check?.unreachable ? 'unreachable' : null
}

function SearchNote({ meaning, hasModel }: { meaning: Search['meaning']; hasModel: boolean }) {
  const isOnline = useOnline()
  if (meaning === 'ready') return null
  let text = isOnline
    ? 'Exact words only. The search model did not load. Pin tries again with your next search.'
    : 'Exact words only. You are offline and the search model is not on this device yet.'
  if (meaning === 'waiting') {
    text = hasModel
      ? 'Exact words so far. Looking for similar topics.'
      : 'Exact words so far. Similar topics follow once the search model is here (34 MB, once).'
  }
  return (
    <div className="page axis pt-3 text-[13.5px] text-quiet">
      <p className={meaning === 'waiting' ? 'if-slow' : undefined}>{text}</p>
    </div>
  )
}

function Missing({ onBack }: { onBack: () => void }) {
  return (
    <main className="page axis py-6">
      <h1 className="text-[20px] font-bold">This pin was deleted</h1>
      <div className="mt-3">
        <button type="button" className="button main-action" onClick={onBack}>
          All pins
        </button>
      </div>
    </main>
  )
}

function Escapable({ onEscape, children }: { onEscape: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault() // otherwise the browser closes the popup
      onEscape()
    }
    addEventListener('keydown', onKeyDown)
    return () => removeEventListener('keydown', onKeyDown)
  }, [onEscape])
  return children
}

/** Up and down walk through the search field and the results. Right opens the details. */
function ListKeys({
  input,
  results,
  onDetails,
  children,
}: {
  input: RefObject<HTMLInputElement | null>
  results: SearchResult[]
  onDetails: (pin: Pin, passage: string) => void
  children: ReactNode
}) {
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const target = event.target as HTMLElement
    const pinId = target.dataset.entry
    if (!pinId && target !== input.current) return
    const result = results.find(({ pin }) => pin.id === pinId)
    if (result && event.key === 'ArrowRight') {
      event.preventDefault()
      return onDetails(result.pin, result.passage)
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    const entries = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-entry]')]
    const at = entries.findIndex((entry) => entry.dataset.entry === pinId) + step
    const next = at === -1 && pinId ? input.current : entries[at]
    if (!next) return
    event.preventDefault()
    next.focus()
  }
  // biome-ignore lint/a11y/noStaticElementInteractions: it only moves the focus between links.
  return <div onKeyDown={onKeyDown}>{children}</div>
}
