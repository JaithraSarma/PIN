import type { Check, Pin, Watch, WatchKind } from '@pin/core/types'
import { type ReactNode, useState } from 'react'
import { hasStarted, moment, price, site, WATCHING } from './format.ts'
import { type Result, useAction } from './use-action.ts'
import { useKeptFocus } from './use-kept-focus.ts'
import { useOnline } from './use-online.ts'

const DAY = 24 * 60 * 60 * 1000
const DROPS = [5, 10, 20, 30]

export interface WatchFacts {
  /** Null where watches never run, such as the web app. */
  deviceId: string | null
  check: Check | null
  /** A watch the user asked for that has not started. */
  request: { kind: WatchKind; dropPercent: number | null; failure: string | null } | null
}

export interface WatchActions {
  arm: (pin: Pin, kind: WatchKind, dropPercent: number | null) => Promise<Result>
  cancel: (pinId: string) => Promise<Result>
}

/** What there is to watch now. The suggestion was made when the page was pinned. */
function watchable(pin: Pin): WatchKind | null {
  const kind = pin.watch?.kind ?? pin.suggestedWatch
  if (kind === 'event' && (pin.eventAt === null || pin.eventAt - Date.now() <= DAY)) return null
  return kind
}

export function hasWatchSection(pin: Pin, facts: WatchFacts): boolean {
  return Boolean(pin.watch || facts.request || pin.product || pin.eventAt)
}

export function WatchSection({
  pin,
  facts,
  actions,
}: {
  pin: Pin
  facts: WatchFacts
  actions: WatchActions
}) {
  const { busy, message, run } = useAction()
  const isOnline = useOnline()
  const { watch } = pin
  const { request, check } = facts
  const section = useKeptFocus()
  const [isChecking, setIsChecking] = useState(false)

  const kind = watchable(pin)
  const [drop, setDrop] = useState(watch?.dropPercent ?? request?.dropPercent ?? DROPS[0] ?? 5)

  const runsHere = facts.deviceId !== null
  const isElsewhere = watch?.deviceId !== facts.deviceId
  const isUnreachable = check?.watchId === watch?.id && check?.unreachable === true
  const failure = request?.failure ?? null
  const arm = (asked: WatchKind) => {
    if (busy) return
    run(() => actions.arm(pin, asked, asked === 'price' ? drop : null))
    setIsChecking(asked !== 'event')
  }
  const cancel = () => {
    if (busy) return
    run(() => actions.cancel(pin.id))
    setIsChecking(false)
  }
  const stop = (label: string) => (
    <button type="button" className="button" aria-disabled={busy} onClick={cancel}>
      {label}
    </button>
  )
  const start = (label: string, asked: WatchKind | null, isMain = false) =>
    asked &&
    runsHere && (
      <button
        type="button"
        className={isMain ? 'button main-action' : 'button'}
        aria-disabled={busy}
        disabled={asked !== 'event' && !isOnline}
        onClick={() => arm(asked)}
      >
        {label}
      </button>
    )

  let state: ReactNode
  let buttons: ReactNode
  if (request && !failure) {
    state = (
      <p>
        Waiting for access to {site(pin)}. Your browser asks for it once. Without it, Pin cannot
        check the page.
      </p>
    )
    buttons = (
      <>
        {start('Ask again', request.kind, true)}
        {stop('Do not watch')}
      </>
    )
  } else if (request && failure) {
    state = <p>Not watching. {failure}</p>
    buttons = (
      <>
        {start('Try again', request.kind)}
        {stop('Do not watch')}
      </>
    )
  } else if (watch && hasStarted(watch)) {
    state = (
      <p>
        This started {moment(watch.eventAt ?? 0)}. {outcome(watch, isElsewhere)}
      </p>
    )
    buttons = stop('Remove this notice')
  } else if (watch?.state === 'fired') {
    state = (
      <>
        <p>
          <mark>{watch.change ?? 'Changed'}</mark>
        </p>
        <p className="mt-1">
          Noticed {watch.firedAt === null ? '' : moment(watch.firedAt)}. Pin tells you once and then
          stops watching.
        </p>
      </>
    )
    buttons = (
      <>
        {start('Watch again', kind)}
        {stop('Remove this notice')}
      </>
    )
  } else if (watch && isElsewhere) {
    // Perhaps this browser: deleting its pins also gave it a new id.
    state = (
      <p>
        {WATCHING[watch.kind]} on the device where you started it. Only that device can tell you,
        and only if you have not deleted its pins since.
      </p>
    )
    buttons = (
      <>
        {start('Watch on this device instead', kind)}
        {stop('Stop watching')}
      </>
    )
  } else if (watch && isUnreachable) {
    state = (
      <p>
        Pin has not been able to read this page for two weeks, so it may miss a change. Open the
        page to see if it still exists, or start the watch again.
      </p>
    )
    buttons = (
      <>
        {start('Start again', kind, true)}
        {stop('Stop watching')}
      </>
    )
  } else if (watch) {
    state = <ArmedWatch pin={pin} nextCheckAt={check?.nextCheckAt ?? null} />
    buttons = stop('Stop watching')
  } else if (kind && runsHere) {
    state = <Offer pin={pin} kind={kind} drop={drop} onDrop={setDrop} />
    buttons = start(OFFERS[kind], kind, true)
  } else {
    state = <p>{nothingToWatch(pin, runsHere)}</p>
  }

  return (
    <section ref={section} tabIndex={-1} aria-label="Watch" className="outline-none">
      {busy ? <p>One moment.{isChecking && ' Pin is checking the page.'}</p> : state}
      {buttons && <div className="mt-2 flex flex-wrap gap-2">{buttons}</div>}
      {!isOnline && runsHere && kind && kind !== 'event' && !busy && (
        <p className="mt-2">You are offline. A watch can start when you are connected.</p>
      )}
      <p role="status" className="mt-1">
        {/* A failure is stored with the request, and shown above. */}
        {message !== failure && message}
      </p>
    </section>
  )
}

const OFFERS: Record<WatchKind, string> = {
  price: 'Watch the price',
  availability: 'Tell me when it is back',
  event: 'Remind me the day before',
}

function Offer({
  pin,
  kind,
  drop,
  onDrop,
}: {
  pin: Pin
  kind: WatchKind
  drop: number
  onDrop: (percent: number) => void
}) {
  if (kind === 'event') return <p>Starts {moment(pin.eventAt ?? 0)}.</p>
  const access = `Your browser will ask to give Pin access to ${site(pin)}.`
  if (kind === 'availability') {
    return <p>Out of stock when you pinned it. Pin looks once a day and tells you once. {access}</p>
  }
  return (
    <>
      <p>
        {price(pin.product)} when you pinned it. Pin looks once a day and tells you once. {access}
      </p>
      <p className="mt-2">
        <label>
          Tell me when it drops by{' '}
          <select
            className="field w-auto"
            value={drop}
            onChange={(event) => onDrop(Number(event.target.value))}
          >
            {DROPS.map((percent) => (
              <option key={percent} value={percent}>
                {percent}% or more
              </option>
            ))}
          </select>
        </label>
      </p>
    </>
  )
}

function ArmedWatch({ pin, nextCheckAt }: { pin: Pin; nextCheckAt: number | null }) {
  const { watch } = pin
  if (!watch) return null
  if (watch.kind === 'event') {
    return (
      <p>
        Pin will tell you once, in the 24 hours before it starts {moment(watch.eventAt ?? 0)}, if
        the browser is open then.
      </p>
    )
  }
  const goal =
    watch.kind === 'price'
      ? `Pin will tell you once if it drops ${watch.dropPercent}% or more from ${price(watch.baseline)}.`
      : 'Pin will tell you once when it is back in stock.'
  return (
    <>
      <p>
        {WATCHING[watch.kind]}. {goal}
      </p>
      {nextCheckAt !== null && (
        <p className="mt-1 text-quiet">
          {nextCheckAt <= Date.now()
            ? 'The next check is due within the hour, while the browser is open.'
            : `Next check ${moment(nextCheckAt)} or later, while the browser is open.`}
        </p>
      )}
    </>
  )
}

/** What became of the ping for an event that has started. */
function outcome(watch: Watch, isElsewhere: boolean): string {
  if (watch.state === 'fired') {
    return watch.firedAt === null ? '' : `Pin set off your reminder ${moment(watch.firedAt)}.`
  }
  if (isElsewhere) return 'This device does not know whether you were reminded.'
  return 'Pin did not tell you in time. It can do so only while the browser is open.'
}

function nothingToWatch(pin: Pin, runsHere: boolean): string {
  if (pin.eventAt !== null) {
    const isOver = pin.eventAt <= Date.now()
    return `${isOver ? 'Started' : 'Starts'} ${moment(pin.eventAt)}.`
  }
  if (!runsHere) return 'Watches are started in the browser extension.'
  return 'This page does not state a price or stock status that Pin can check.'
}
