import type { GroqStatus } from '@pin/core/structure'
import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { Confirm } from './confirm.tsx'
import { DataLinks } from './data-links.tsx'
import { day } from './format.ts'
import { Leaves } from './leaves.tsx'
import { type SyncActions, SyncSection, type SyncState } from './sync-section.tsx'
import { type Result, useAction } from './use-action.ts'
import { useKeptFocus } from './use-kept-focus.ts'

export interface PublicPage {
  id: string
  title: string
  /** Of the public page, not of the page that was pinned. Null when it is not known. */
  url: string | null
  createdAt: number
}

export interface SettingsProps {
  pinCount: number
  /** `failed`: the browser did not accept the script that reads pages. */
  capture: 'off' | 'on' | 'needs-permission' | 'failed'
  blockedSites: string[]
  groq: GroqStatus
  sync: SyncState
  syncEmail: string | null
  /** Public pages of deleted pins that are still up. */
  sharesToDelete: number
  /** Sites with a watch that this device checks. */
  watchedSites: string[]
  syncHost: string | null
  actions: SettingsActions
}

export interface SettingsActions extends SyncActions {
  exportPins: () => Promise<Result>
  importPins: (file: File) => Promise<Result>
  deleteEverything: (where: 'everywhere' | 'this-device') => Promise<Result>
  /** Must be the first thing that a click does, because the browser asks for permission. */
  startCapture: () => Promise<Result>
  stopCapture: () => Promise<Result>
  setBlockedSites: (sites: string[]) => Promise<Result>
  /** Like `startCapture`: Firefox asks for consent to send data. */
  setGroqKey: (key: string | null) => Promise<Result>
  /** Like `setGroqKey`, because it uses the saved key again after `no-consent`. */
  resumeGroq: () => Promise<Result>
  listShares: () => Promise<{ ok: true; shares: PublicPage[] } | { ok: false; reason: string }>
  removeShare: (id: string) => Promise<Result>
}

export function Settings(props: SettingsProps) {
  const { actions, sync } = props
  const hasAccount = sync.state !== 'unavailable' && sync.state !== 'signed-out'

  // The sections are not there yet when the browser looks for the one in the address.
  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
  }, [])

  return (
    <>
      <header className="cloth">
        <div className="page axis tight pt-4 pb-4">
          <p className="side wordmark">Pin</p>
          <h1 className="text-[20px] leading-8 font-bold">Settings</h1>
        </div>
      </header>
      <main className="page flex max-w-[780px] flex-col gap-9 pt-7">
        <YourData {...props} />
        <Section id="leaves" label="What leaves your device">
          <Leaves {...props} />
        </Section>
        <Section id="capture" label="Automatic pinning">
          <Capture {...props} />
        </Section>
        <Section id="titles" label="Better titles">
          <GroqKey groq={props.groq} actions={actions} />
        </Section>
        <Section id="sync" label="Sync">
          <SyncSection sync={sync} email={props.syncEmail} actions={actions} />
        </Section>
        {sync.state !== 'unavailable' && (
          <Section id="public" label="Public pages">
            {hasAccount ? (
              <PublicPages {...props} waitsForClick={sync.state === 'no-consent'} />
            ) : (
              <p>None that Pin can see. Sign in to list the pages you made with an account.</p>
            )}
          </Section>
        )}
      </main>
      <DataLinks settingsUrl="" inSettings />
    </>
  )
}

export function Section({
  id,
  label,
  children,
}: {
  id: string
  label: string
  children: ReactNode
}) {
  const section = useKeptFocus()
  return (
    <section
      ref={section}
      id={id}
      tabIndex={-1}
      aria-labelledby={`${id}-label`}
      className="axis stack scroll-mt-4 outline-none"
    >
      <h2 id={`${id}-label`} className="side text-[14.5px] text-ink font-bold">
        {label}
      </h2>
      <div className="max-w-[62ch]">{children}</div>
    </section>
  )
}

type DataActions = Pick<SettingsActions, 'exportPins' | 'importPins' | 'deleteEverything'>

export function YourData({
  pinCount,
  sync,
  actions,
  isWebApp = false,
}: Pick<SettingsProps, 'pinCount' | 'sync'> & {
  actions: DataActions
  /** The web app records no visits and has no access to sites. */
  isWebApp?: boolean
}) {
  const { busy, message, run } = useAction()
  const pins = `${pinCount} ${pinCount === 1 ? 'pin' : 'pins'}`
  const hasCloud = sync.state !== 'unavailable'
  const remove = (where: 'everywhere' | 'this-device') => () =>
    run(() => actions.deleteEverything(where), 'Everything is deleted.')

  return (
    <Section id="export" label="Your data">
      <p>
        {pins} in this browser. An export is one file with all of them.
        {!isWebApp && ' It also has the scores of your visits, without addresses, and no keys.'}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="button main-action"
          aria-disabled={busy}
          onClick={() => run(actions.exportPins, 'Saved to your downloads.')}
        >
          Export
        </button>
        <label className="button cursor-pointer has-aria-disabled:opacity-60 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-link">
          Import
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            aria-disabled={busy}
            onClick={(event) => busy && event.preventDefault()}
            onChange={(event) => {
              const input = event.currentTarget
              const file = input.files?.[0]
              // Emptied, so that the same file can be chosen again.
              if (file) run(() => actions.importPins(file)).finally(() => (input.value = ''))
            }}
          />
        </label>
      </div>
      <div id="delete" className="mt-4 scroll-mt-4">
        <Confirm
          label="Delete everything"
          busy={busy}
          keep="Keep everything"
          question={
            <p>
              This deletes {pins}
              {isWebApp ? ' and your settings' : ", your settings and Pin's access to sites"}. It
              cannot be undone.
              {hasCloud &&
                ' "Delete everywhere" also deletes your account, the cloud copy and your public pages.'}
            </p>
          }
          choices={
            hasCloud
              ? [
                  { label: 'Delete everywhere', run: remove('everywhere') },
                  { label: 'Only on this device', run: remove('this-device') },
                ]
              : [{ label: `Delete ${pins}`, run: remove('everywhere') }]
          }
        />
      </div>
      <p role="status" className="mt-2">
        {message}
      </p>
    </Section>
  )
}

const CAPTURE_ACTION = {
  off: 'Turn on',
  'needs-permission': 'Give access again',
  failed: 'Try again',
}

function Capture({ capture, blockedSites, actions }: SettingsProps) {
  const { busy, message, run } = useAction()
  const sites = useAction()
  const start = () => run(actions.startCapture, 'Tabs that are open now count after a reload.')
  const stop = () => run(actions.stopCapture)

  function saveSites(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = String(new FormData(event.currentTarget).get('sites'))
    const list = text.split(/[\s,]+/).filter(Boolean)
    sites.run(() => actions.setBlockedSites(list), 'Saved.')
  }

  return (
    <>
      <p>
        <strong>
          {capture === 'on' && 'On. '}
          {capture === 'off' && 'Off. '}
          {capture === 'needs-permission' && 'Paused, because the browser took the access away. '}
          {capture === 'failed' && 'Not running, because the browser did not start it. '}
        </strong>
        {capture === 'on' ? 'Pin saves' : 'Pin can save'} pages you spend real time on. This is
        experimental: in our hardest test, 8 of the 22 pages it saved were not worth keeping.
      </p>
      <p className="mt-2">
        It needs access to every site. It skips pages it recognises as mail, banking, health,
        sign-in or checkout, and never runs in private windows.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {capture !== 'on' && (
          <button type="button" className="button" aria-disabled={busy} onClick={start}>
            {CAPTURE_ACTION[capture]}
          </button>
        )}
        {capture !== 'off' && (
          <button type="button" className="button" aria-disabled={busy} onClick={stop}>
            Turn off
          </button>
        )}
      </div>
      <p role="status" className="mt-2">
        {message}
      </p>
      <form className="mt-4" onSubmit={saveSites}>
        <label htmlFor="sites" className="block font-semibold">
          Never save from these sites
        </label>
        <textarea
          id="sites"
          name="sites"
          rows={3}
          className="field mt-1 block"
          placeholder="example.com"
          aria-describedby="sites-help"
          key={blockedSites.join()}
          defaultValue={blockedSites.join('\n')}
        />
        <p id="sites-help" className="mt-1 text-quiet">
          One per line. Subdomains are included.
        </p>
        <button type="submit" className="button mt-2" aria-disabled={sites.busy}>
          Save the list
        </button>
        <p role="status" className="mt-2">
          {sites.message}
        </p>
      </form>
    </>
  )
}

function GroqKey({
  groq,
  actions,
}: Pick<SettingsProps, 'groq'> & {
  actions: Pick<SettingsActions, 'setGroqKey' | 'resumeGroq'>
}) {
  const { setGroqKey, resumeGroq } = actions
  const { busy, message, run } = useAction()

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const key = String(new FormData(form).get('key')).trim()
    if (!key) return
    run(() => setGroqKey(key), 'Key saved. New pins use it.').then(({ ok }) => ok && form.reset())
  }

  return (
    <>
      <p>
        Without a key, titles and summaries come from the page itself. With your own free{' '}
        <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer">
          Groq key
        </a>
        , a model writes them. Groq then receives part of the text of new pins.
      </p>
      {groq === 'ready' && <p className="mt-2">A key is saved in this browser.</p>}
      {groq === 'waiting' && (
        <p className="mt-2">
          Groq is busy or did not answer. Pins keep the title and summary of the page meanwhile, and
          Pin asks again by itself.
        </p>
      )}
      {groq === 'bad-key' && (
        <p className="mt-2 text-danger">
          Groq refused your key. Pins keep the title and summary of the page. Enter a new key, or
          remove this one.
        </p>
      )}
      {groq === 'no-consent' && (
        <p className="mt-2">
          <strong>Off.</strong> You took back the permission to send data in the browser's settings.
          Pins keep the title and summary of the page.
        </p>
      )}
      {(groq === 'no-key' || groq === 'bad-key') && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={save}>
          <label className="w-full max-w-[380px]">
            <span className="block font-semibold">Groq key</span>
            <input
              name="key"
              type="password"
              required
              autoComplete="off"
              className="field mt-1"
              placeholder="gsk_"
            />
          </label>
          <button type="submit" className="button" aria-disabled={busy}>
            Save the key
          </button>
        </form>
      )}
      {groq !== 'no-key' && (
        <div className="mt-3 flex flex-wrap gap-2">
          {groq === 'no-consent' && (
            <button
              type="button"
              className="button"
              aria-disabled={busy}
              onClick={() => run(resumeGroq)}
            >
              Turn Groq on again
            </button>
          )}
          <button
            type="button"
            className="button"
            aria-disabled={busy}
            onClick={() => run(() => setGroqKey(null), 'Key removed.')}
          >
            Remove the key
          </button>
        </div>
      )}
      <p role="status" className="mt-2">
        {message}
      </p>
    </>
  )
}

export function PublicPages({
  sharesToDelete,
  actions,
  waitsForClick = false,
}: Pick<SettingsProps, 'sharesToDelete'> & {
  actions: Pick<SettingsActions, 'listShares' | 'removeShare'>
  /** Without consent nothing is sent that nobody asked for, not even to load this list. */
  waitsForClick?: boolean
}) {
  const { listShares, removeShare } = actions
  const { busy, message, run } = useAction()
  const [pages, setPages] = useState<PublicPage[] | string | null>(null)
  const [round, setRound] = useState(0)
  const isWaiting = waitsForClick && round === 0

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new round means asking again.
  useEffect(() => {
    if (isWaiting) return
    let isCurrent = true
    listShares().then((result) => {
      if (isCurrent) setPages(result.ok ? result.shares : result.reason)
    })
    return () => {
      isCurrent = false
    }
  }, [listShares, round, isWaiting])

  async function remove(id: string) {
    const result = await run(() => removeShare(id), 'The page is gone.')
    if (!result.ok) return
    setPages((now) => (Array.isArray(now) ? now.filter((page) => page.id !== id) : now))
  }

  return (
    <>
      {pages === null && isWaiting && (
        <button type="button" className="button" onClick={() => setRound(1)}>
          Show public pages
        </button>
      )}
      {pages === null && !isWaiting && (
        <p className="if-slow">Asking the cloud for your public pages.</p>
      )}
      {typeof pages === 'string' && (
        <>
          <p>The list could not be loaded. {pages}</p>
          <button type="button" className="button mt-2" onClick={() => setRound(round + 1)}>
            Load the list
          </button>
        </>
      )}
      {Array.isArray(pages) && pages.length === 0 && (
        <p>None. A pin becomes public only when you make a page for it.</p>
      )}
      {Array.isArray(pages) && pages.length > 0 && (
        <>
          <p>Anyone with the link can read these.</p>
          <ul className="mt-2 flex flex-col gap-3">
            {pages.map((page) => (
              <li key={page.id} className="flex items-start justify-between gap-4">
                <span>
                  {page.url ? (
                    <a href={page.url} target="_blank" rel="noreferrer">
                      {page.title}
                    </a>
                  ) : (
                    page.title
                  )}{' '}
                  <span className="text-quiet">{day(page.createdAt)}</span>
                </span>
                <Confirm
                  label="Remove"
                  name={`Remove the public page of ${page.title}`}
                  question="Remove this public page? Its link stops working for everyone."
                  choices={[{ label: 'Remove it', run: () => remove(page.id) }]}
                  keep="Keep it"
                  busy={busy}
                />
              </li>
            ))}
          </ul>
        </>
      )}
      {sharesToDelete > 0 && (
        <p className="mt-2">
          {sharesToDelete === 1
            ? 'The page of a deleted pin is still up. '
            : `The pages of ${sharesToDelete} deleted pins are still up. `}
          Pin removes {sharesToDelete === 1 ? 'it' : 'them'} at the next sync.
        </p>
      )}
      <p role="status" className="mt-2">
        {message}
      </p>
    </>
  )
}
