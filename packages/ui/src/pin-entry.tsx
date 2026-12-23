import type { SearchResult } from '@pin/core/search'
import type { Pin } from '@pin/core/types'
import { memo, type ReactNode } from 'react'
import { day, hasStarted, site, WATCHING } from './format.ts'
import { Marked } from './marked.tsx'
import { findMatches, splitAtMatch } from './matches.ts'

const WEEK = 7 * 24 * 60 * 60 * 1000

export interface EntryProps {
  result: SearchResult
  /** Empty when this is a plain list. */
  query: string
  watchTrouble?: 'unreachable' | 'failed' | null
  onOpen?: (pinId: string) => void
  onDetails?: (pin: Pin, passage: string) => void
  onReject?: (pin: Pin) => void
}

/**
 * One pin. In a search the matching word starts on the line where the query starts, with what comes
 * before it on the left, so the eye can run down one column.
 */
export const Entry = memo(function Entry(props: EntryProps) {
  const { result, query, watchTrouble = null, onOpen, onDetails, onReject } = props
  const { pin, passage } = result
  const match = query ? splitAtMatch(passage, query) : null
  const isInTitle = query !== '' && findMatches(pin.title, query).length > 0
  const text = query && !isInTitle ? passage : pin.summary || passage

  let note: ReactNode = null
  const watch = pin.watch && !hasStarted(pin.watch) ? pin.watch : null
  if (watch?.state === 'fired' && watch.change) note = <mark>{watch.change}</mark>
  else if (watchTrouble === 'failed') note = 'The watch did not start. See details.'
  else if (watchTrouble === 'unreachable') note = 'The watch cannot read this page. See details.'
  else if (watch?.state === 'armed') note = WATCHING[watch.kind]
  const isFreshAuto = pin.source === 'auto' && !query && Date.now() - pin.pinnedAt < WEEK

  return (
    <li className="axis entry page">
      <span className="side truncate" title={pin.hostname}>
        {site(pin)}
      </span>
      <a
        id={`pin-${pin.id}`}
        data-entry={pin.id}
        href={pin.url}
        target="_blank"
        rel="noreferrer"
        className="entry-title line-clamp-2"
        onClick={() => onOpen?.(pin.id)}
      >
        <Marked text={pin.title} query={query} />
      </a>
      {onDetails && (
        <button
          type="button"
          className="open-details"
          aria-label={`Details of ${pin.title}`}
          onClick={() => onDetails(pin, passage)}
        >
          <svg width="8" height="14" viewBox="0 0 8 14" fill="none" aria-hidden="true">
            <path d="M1 1l6 6-6 6" stroke="currentColor" strokeWidth="1.75" />
          </svg>
        </button>
      )}
      <div className="side">
        {match?.before && <div className="before">{match.before}</div>}
        <div>{day(pin.pinnedAt)}</div>
        {query && !match && !isInTitle && !result.isWeak && <div>Similar topic</div>}
      </div>
      <div>
        <p className={query ? 'line-clamp-3' : 'line-clamp-2'}>
          {match ? <Marked text={match.after} query={query} /> : text}
        </p>
        {note && <p className="mt-1 text-[13px]">{note}</p>}
        {isFreshAuto && (
          <p className="mt-1 text-[13px] text-quiet">
            Saved by Pin.{' '}
            {onReject && (
              <button
                type="button"
                className="text-button"
                aria-label={`Not worth keeping: ${pin.title}`}
                aria-describedby={pin.shareId ? `goes-${pin.id}` : undefined}
                onClick={() => onReject(pin)}
              >
                Not worth keeping
              </button>
            )}
            {onReject && pin.shareId && (
              <span id={`goes-${pin.id}`}> Deletes the pin and its public page.</span>
            )}
          </p>
        )}
      </div>
    </li>
  )
})
