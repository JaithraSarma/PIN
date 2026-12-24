import { passageUrl } from '@pin/core/passage-url'
import { related } from '@pin/core/search'
import { collapse, selections } from '@pin/core/selections'
import type { Pin } from '@pin/core/types'
import { type ReactNode, type Ref, useEffect, useMemo, useRef, useState } from 'react'
import { Confirm } from './confirm.tsx'
import { moment, site } from './format.ts'
import { Marked } from './marked.tsx'
import { splitAtMatch } from './matches.ts'
import { ShareSection, type Sharing } from './share-section.tsx'
import { type Result, useAction } from './use-action.ts'
import {
  hasWatchSection,
  type WatchActions,
  type WatchFacts,
  WatchSection,
} from './watch-section.tsx'

const SHORT_PASSAGE = 420
const MAX_BEGINNING = 3000
const TITLE_PROBLEMS = {
  'bad-key': 'From the page itself, because Groq refused your key.',
  'no-consent': 'From the page itself, because Pin has no permission to send text to Groq.',
  waiting: 'From the page itself for now. Groq did not answer, and Pin will ask again.',
}

export interface PinDetailProps {
  pin: Pin
  pins: Pin[]
  /** The search that led here, and the passage it found. */
  found: { query: string; passage: string } | null
  watch: WatchFacts
  watchActions: WatchActions
  sharing: Sharing | null
  /** Whether this pin has a cloud copy that other devices follow. */
  isSynced?: boolean
  /** Why a model has not written the title and summary yet, if one should. */
  titleProblem: keyof typeof TITLE_PROBLEMS | null
  settingsUrl: string
  onBack: () => void
  onOpen: (pinId: string) => void
  onShow: (pinId: string) => void
  onSearch: (query: string) => void
  onDelete: (pin: Pin) => Promise<Result>
  /** Removes one of the texts that the user selected. */
  onRemoveSelection: (pin: Pin, text: string) => Promise<Result>
}

export function PinDetail(props: PinDetailProps) {
  const { pin, pins, found, titleProblem, settingsUrl, isSynced = false } = props
  const heading = useRef<HTMLHeadingElement>(null)
  const selectedList = useRef<HTMLUListElement>(null)
  const selected = selections(pin)
  const { busy, message, run } = useAction()
  const near = useMemo(() => related(pin, pins), [pin, pins])
  const goes = [isSynced && 'its cloud copy', pin.shareId && 'its public page'].filter(Boolean)
  const withPin = goes.length === 0 ? '' : `${goes.length > 1 ? ',' : ' and'} ${goes.join(' and ')}`
  const elsewhere = isSynced ? ' Your other synced devices delete it too.' : ''
  const remove = () => run(() => props.onDelete(pin))

  // biome-ignore lint/correctness/useExhaustiveDependencies: another pin is another page.
  useEffect(() => {
    heading.current?.focus()
    scrollTo(0, 0)
  }, [pin.id])

  // The button that removed a text goes with it. By then the focus may also be somewhere else.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it runs when a text has gone.
  useEffect(() => {
    if (document.activeElement !== document.body) return
    const next = selectedList.current ?? heading.current
    next?.focus({ preventScroll: true })
  }, [selected.length])

  // A notification leads here, so what it is about comes first.
  const isNews = pin.watch?.state === 'fired'
  const watchPart = hasWatchSection(pin, props.watch) && (
    <Part label="Watch">
      <WatchSection pin={pin} facts={props.watch} actions={props.watchActions} />
    </Part>
  )

  return (
    <>
      <header className="cloth">
        <div className="page axis pt-3 pb-3.5">
          <div className="side">
            <button type="button" className="min-h-[28px] underline" onClick={props.onBack}>
              All pins
            </button>
          </div>
          <div>
            <h1
              ref={heading}
              tabIndex={-1}
              className="text-[20px] leading-[27px] font-bold outline-none"
            >
              {pin.title}
            </h1>
            <a
              href={pin.url}
              target="_blank"
              rel="noreferrer"
              className="mt-1.5 inline-block"
              onClick={() => props.onOpen(pin.id)}
            >
              Open on {site(pin)}
            </a>
          </div>
        </div>
      </header>
      <main className="page axis gap-y-5 pt-4">
        {isNews && watchPart}
        <Part label="Summary">
          {pin.summary || (
            <span className="text-quiet">This page did not come with a summary.</span>
          )}
          {titleProblem && (
            <p className="mt-1 text-quiet">
              {TITLE_PROBLEMS[titleProblem]}{' '}
              {titleProblem !== 'waiting' && (
                <a href={`${settingsUrl}#titles`}>
                  {titleProblem === 'bad-key' ? 'Change the key' : 'Open the settings'}
                </a>
              )}
            </p>
          )}
        </Part>
        <Passage pin={pin} found={found} />
        {selected.length > 0 && (
          <Selected
            list={selectedList}
            pin={pin}
            texts={selected}
            query={found?.query ?? ''}
            onOpen={props.onOpen}
            onRemove={props.onRemoveSelection}
          />
        )}
        {!isNews && watchPart}
        {pin.entities.length > 0 && (
          <Part label="Mentions">
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {pin.entities.map((entity) => (
                <li key={`${entity.type} ${entity.name}`}>
                  <button
                    type="button"
                    className="text-button"
                    aria-label={`Search for ${entity.name}`}
                    onClick={() => props.onSearch(entity.name)}
                  >
                    {entity.name}
                  </button>
                </li>
              ))}
            </ul>
          </Part>
        )}
        {near.length > 0 && (
          <Part label="Related">
            <ul className="flex flex-col gap-1.5">
              {near.map((other) => (
                <li key={other.id}>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => props.onShow(other.id)}
                  >
                    {other.title}
                  </button>{' '}
                  <span className="text-quiet">{site(other)}</span>
                </li>
              ))}
            </ul>
          </Part>
        )}
        <Part label="Saved">
          <Origin
            pin={pin}
            busy={busy}
            effect={`Deletes the pin${withPin}.${elsewhere}`}
            onReject={remove}
          />
        </Part>
        {props.sharing && (
          <Part label="Share">
            <ShareSection pin={pin} sharing={props.sharing} settingsUrl={settingsUrl} />
          </Part>
        )}
        <div>
          <Confirm
            label="Delete this pin"
            question={`Delete this pin${withPin}?${elsewhere} This cannot be undone.`}
            choices={[{ label: 'Delete', run: remove }]}
            keep="Keep it"
            busy={busy}
          />
          <p role="alert" className="mt-2">
            {message}
          </p>
        </div>
      </main>
    </>
  )
}

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <h2 className="side">{label}</h2>
      <div>{children}</div>
    </>
  )
}

function Passage({ pin, found }: Pick<PinDetailProps, 'pin' | 'found'>) {
  if (!found && selections(pin).length > 0) return null
  const text = found?.passage || pin.text.slice(0, MAX_BEGINNING)
  if (!text || text === pin.summary) return null
  return (
    <Part label={found ? 'Passage' : 'Begins with'}>
      <Excerpt text={text} query={found?.query ?? ''} />
    </Part>
  )
}

function Selected({
  list,
  pin,
  texts,
  query,
  onOpen,
  onRemove,
}: {
  list: Ref<HTMLUListElement>
  pin: Pin
  texts: string[]
  query: string
  onOpen: PinDetailProps['onOpen']
  onRemove: PinDetailProps['onRemoveSelection']
}) {
  const { busy, message, run } = useAction()
  return (
    <Part label="You selected">
      <ul
        ref={list}
        tabIndex={-1}
        aria-label="You selected"
        className="flex flex-col gap-3 outline-none"
      >
        {texts.map((text) => {
          const name = collapse(text)
          const short = name.length > 60 ? `${name.slice(0, 60).trimEnd()}…` : name
          return (
            <li key={name}>
              <Excerpt text={text} query={query} />
              <div className="mt-1 flex flex-wrap items-baseline gap-x-4">
                <a
                  href={passageUrl(pin.url, text)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Show on page: "${short}"`}
                  onClick={() => onOpen(pin.id)}
                >
                  Show on page
                </a>
                <button
                  type="button"
                  className="text-button"
                  aria-label={`Remove "${short}"`}
                  aria-disabled={busy}
                  onClick={() => run(() => onRemove(pin, text))}
                >
                  Remove
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      <p role="alert">{message}</p>
    </Part>
  )
}

/** A long text is cut until the user asks for the rest. */
function Excerpt({ text, query }: { text: string; query: string }) {
  const [isWhole, setIsWhole] = useState(false)
  const isLong = text.length > SHORT_PASSAGE * 1.3
  return (
    <>
      <p className="max-w-[68ch] whitespace-pre-line">
        <Marked text={isLong && !isWhole ? shorten(text, query) : text} query={query} />
      </p>
      {isLong && (
        <button
          type="button"
          className="text-button mt-1"
          aria-expanded={isWhole}
          onClick={() => setIsWhole(!isWhole)}
        >
          {isWhole ? 'Show less' : 'Show more'}
        </button>
      )}
    </>
  )
}

/** A stretch of the passage with the words of the search in it, from space to space if it has any. */
function shorten(text: string, query: string): string {
  const match = splitAtMatch(text, query)?.start ?? 0
  let from = 0
  if (match > SHORT_PASSAGE / 2) {
    const space = text.indexOf(' ', match - 120)
    from = space >= 0 && space < match ? space + 1 : match - 120
  }
  const limit = from + SHORT_PASSAGE
  const space = text.lastIndexOf(' ', limit)
  const to = space > limit - 40 ? space : limit
  return `${from > 0 ? '… ' : ''}${text.slice(from, to)}${to < text.length ? ' …' : ''}`
}

function Origin({
  pin,
  busy,
  effect,
  onReject,
}: {
  pin: Pin
  busy: boolean
  /** What `onReject` does. */
  effect: string
  onReject: () => void
}) {
  if (pin.source !== 'auto') {
    return (
      <p>
        By you {moment(pin.pinnedAt)}
        {selections(pin).length > 0 && ', with text you selected'}
      </p>
    )
  }
  return (
    <>
      <p>By Pin itself {moment(pin.pinnedAt)}. What spoke for it:</p>
      <ul className="mt-1 list-disc pl-4">
        {pin.why?.reasons.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
      <button type="button" className="button mt-2" aria-disabled={busy} onClick={onReject}>
        Not worth keeping
      </button>
      <p className="mt-1 text-quiet">{effect} Pin will not save this page by itself again.</p>
    </>
  )
}
