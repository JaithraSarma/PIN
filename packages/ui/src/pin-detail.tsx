import { related } from '@pin/core/search'
import type { Pin } from '@pin/core/types'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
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
}

export function PinDetail(props: PinDetailProps) {
  const { pin, pins, found, titleProblem, settingsUrl, isSynced = false } = props
  const heading = useRef<HTMLHeadingElement>(null)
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
  const [isWhole, setIsWhole] = useState(false)
  const text = found?.passage || pin.selection || pin.text
  if (!text || text === pin.summary) return null
  const label = found ? 'Passage' : pin.selection ? 'You selected' : 'Begins with'
  const isLong = text.length > SHORT_PASSAGE * 1.3
  const shown = isLong && !isWhole ? shorten(text, found?.query ?? '') : text.slice(0, 3000)
  return (
    <Part label={label}>
      <p className="max-w-[68ch] whitespace-pre-line">
        <Marked text={shown} query={found?.query ?? ''} />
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
    </Part>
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
        {pin.source === 'selection' && ', with the text you selected'}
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
