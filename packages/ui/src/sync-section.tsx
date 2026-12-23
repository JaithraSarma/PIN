import { MIN_PASSPHRASE_LENGTH } from '@pin/core/types'
import { type FormEvent, useState } from 'react'
import { Confirm } from './confirm.tsx'
import { moment } from './format.ts'
import { type Result, useAction } from './use-action.ts'
import { useOnline } from './use-online.ts'

export type SyncState =
  | { state: 'unavailable' }
  | { state: 'signed-out' | 'no-vault' | 'locked' }
  /** Signed in, but the browser's permission to send data was taken back. */
  | { state: 'no-consent' }
  | { state: 'failed'; at: number; retryAt: number }
  | {
      state: 'synced'
      at: number
      unreadable: number
      /** Pins that stay on this device: the account is full or, if not, they are too large. */
      rejected: number
      full: boolean
    }

export interface SyncActions {
  /** Must be the first thing that a click does, because Firefox asks for consent to send data. */
  sendCode: (email: string) => Promise<Result>
  signIn: (email: string, code: string) => Promise<Result>
  createVault: (passphrase: string) => Promise<Result>
  unlockVault: (passphrase: string) => Promise<Result>
  /** Like `sendCode`, because it also starts sync again after `no-consent`. */
  syncNow: () => Promise<Result>
  signOut: () => Promise<Result>
  /** Where it exists, signing out asks whether the pins should leave this browser too. */
  signOutAndRemove?: () => Promise<Result>
}

interface Props {
  sync: SyncState
  email: string | null
  actions: SyncActions
}

export function SyncSection({ sync, email, actions }: Props) {
  if (sync.state === 'unavailable') {
    return <p>This copy of Pin has no cloud. Use export and import to move your pins.</p>
  }
  if (sync.state === 'signed-out') return <SignIn actions={actions} />
  return (
    <>
      {sync.state === 'no-vault' && <NewPassphrase createVault={actions.createVault} />}
      {sync.state === 'locked' && <Unlock unlockVault={actions.unlockVault} />}
      {sync.state === 'no-consent' && <Stopped syncNow={actions.syncNow} />}
      {(sync.state === 'failed' || sync.state === 'synced') && (
        <Running sync={sync} syncNow={actions.syncNow} />
      )}
      <Account email={email} actions={actions} />
    </>
  )
}

function SignIn({ actions }: { actions: SyncActions }) {
  const { busy, message, run } = useAction()
  const [sentTo, setSentTo] = useState<string | null>(null)

  async function askForCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const address = String(new FormData(event.currentTarget).get('email')).trim()
    const result = await run(() => actions.sendCode(address))
    if (result.ok) setSentTo(address)
  }
  function enterCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = String(new FormData(event.currentTarget).get('code'))
    if (sentTo) run(() => actions.signIn(sentTo, code))
  }

  return (
    <>
      <p>
        Off. Keep the same pins on several devices. They are encrypted before they leave, with a
        passphrase that only you know.
      </p>
      {sentTo === null ? (
        <form key="email" className="mt-3" onSubmit={askForCode}>
          <label className="block">
            <span className="block font-semibold">Email address</span>
            <input name="email" type="email" required autoComplete="email" className="field mt-1" />
          </label>
          <button type="submit" className="button mt-2" aria-disabled={busy}>
            Send me a code
          </button>
        </form>
      ) : (
        <form key="code" className="mt-3" onSubmit={enterCode}>
          <label className="block">
            <span className="block font-semibold">Code sent to {sentTo}</span>
            <input
              name="code"
              required
              // biome-ignore lint/a11y/noAutofocus: the field that was just used is gone.
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              className="field mt-1 max-w-[180px]"
            />
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="submit" className="button" aria-disabled={busy}>
              Sign in
            </button>
            <button type="button" className="button" onClick={() => setSentTo(null)}>
              Use another address
            </button>
          </div>
        </form>
      )}
      <p role="status" className="mt-2">
        {message}
      </p>
    </>
  )
}

function NewPassphrase({ createVault }: Pick<SyncActions, 'createVault'>) {
  const { busy, message, run } = useAction()
  const [mismatch, setMismatch] = useState(false)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const isSame = data.get('first') === data.get('second')
    setMismatch(!isSame)
    if (isSame) run(() => createVault(String(data.get('first'))))
  }

  return (
    <form onSubmit={submit}>
      <p>
        <strong>Choose a passphrase to start.</strong> You enter it once on each device. If you lose
        it, the cloud copy cannot be read or recovered by anyone. Your pins on this device stay.
      </p>
      <label className="mt-3 block">
        <span className="block font-semibold">
          Passphrase, at least {MIN_PASSPHRASE_LENGTH} characters
        </span>
        <input
          name="first"
          type="password"
          required
          minLength={MIN_PASSPHRASE_LENGTH}
          autoComplete="new-password"
          className="field mt-1"
        />
      </label>
      <label className="mt-2 block">
        <span className="block font-semibold">The same again</span>
        <input
          name="second"
          type="password"
          required
          autoComplete="new-password"
          className="field mt-1"
          aria-invalid={mismatch}
          aria-describedby="passphrase-problem"
        />
      </label>
      <button type="submit" className="button mt-2" aria-disabled={busy}>
        Start sync
      </button>
      <p id="passphrase-problem" role="status" className="mt-2">
        {mismatch ? 'The two are not the same. Type them again.' : message}
      </p>
    </form>
  )
}

function Unlock({ unlockVault }: Pick<SyncActions, 'unlockVault'>) {
  const { busy, message, run } = useAction()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const passphrase = String(new FormData(event.currentTarget).get('passphrase'))
    run(() => unlockVault(passphrase))
  }

  return (
    <form onSubmit={submit}>
      <p>
        <strong>Locked.</strong> Enter the passphrase you chose on your other device to read your
        pins here.
      </p>
      <label className="mt-3 block">
        <span className="block font-semibold">Passphrase</span>
        <input
          name="passphrase"
          type="password"
          required
          autoComplete="current-password"
          className="field mt-1"
        />
      </label>
      <button type="submit" className="button mt-2" aria-disabled={busy}>
        Unlock
      </button>
      <p role="status" className="mt-2">
        {message}
      </p>
    </form>
  )
}

function Stopped({ syncNow }: Pick<SyncActions, 'syncNow'>) {
  const { busy, message, run } = useAction()
  return (
    <>
      <p>
        <strong>Off.</strong> You took back the permission to send data in the browser's settings.
      </p>
      <button
        type="button"
        className="button mt-3"
        aria-disabled={busy}
        onClick={() => run(syncNow)}
      >
        Turn sync on again
      </button>
      <p role="status" className="mt-2">
        {message}
      </p>
    </>
  )
}

function pinsNeed(count: number, one: string, many: string): string {
  return count === 1 ? `1 pin ${one}` : `${count} pins ${many}`
}

function Running({
  sync,
  syncNow,
}: {
  sync: Extract<SyncState, { state: 'failed' | 'synced' }>
  syncNow: SyncActions['syncNow']
}) {
  const { busy, message, run } = useAction()
  const isOnline = useOnline()
  return (
    <>
      {!isOnline && <p>You are offline. Changes wait here and sync when you are connected.</p>}
      {isOnline && sync.state === 'failed' && (
        <p>
          <strong>Sync did not work {moment(sync.at)}.</strong> Your pins are safe on this device.
          Pin tries again {moment(sync.retryAt)}.
        </p>
      )}
      {sync.state === 'synced' && (
        <>
          <p>
            <strong>On.</strong> Last synced {moment(sync.at)}.
          </p>
          {sync.full && (
            <p className="mt-2">
              <strong>Your cloud space is full.</strong>{' '}
              {pinsNeed(sync.rejected, 'or its latest change is', 'or their latest changes are')}{' '}
              only on this device. An account holds 50 MB and 10,000 pins, and deleted pins still
              count as pins. Deleting pins makes room in the 50 MB. For the 10,000, only a new
              account does.
            </p>
          )}
          {!sync.full && sync.rejected > 0 && (
            <p className="mt-2">
              {pinsNeed(
                sync.rejected,
                'is too large to sync and stays',
                'are too large to sync and stay',
              )}{' '}
              on this device only.
            </p>
          )}
          {sync.unreadable > 0 && (
            <p className="mt-2">
              {pinsNeed(sync.unreadable, 'in the cloud', 'in the cloud')} could not be read. Update
              Pin on this device. If that does not help, the cloud copy is damaged.
            </p>
          )}
        </>
      )}
      <button
        type="button"
        className="button mt-3"
        aria-disabled={busy}
        disabled={!isOnline}
        onClick={() => run(syncNow, 'Synced.')}
      >
        {busy ? 'Syncing' : 'Sync now'}
      </button>
      <p role="status" className="mt-2">
        {message}
      </p>
    </>
  )
}

function Account({ email, actions }: { email: string | null; actions: SyncActions }) {
  const { busy, message, run } = useAction()
  const { signOut, signOutAndRemove } = actions
  const status = <p role="status">{message}</p>
  if (signOutAndRemove) {
    return (
      <div className="mt-4">
        {email && <p className="mb-2">Signed in as {email}.</p>}
        <Confirm
          label="Sign out"
          question="Remove the pins from this browser too? They stay in the cloud and on your other devices."
          choices={[
            { label: 'Sign out and remove pins', run: () => run(signOutAndRemove) },
            { label: 'Sign out, keep pins', run: () => run(signOut) },
          ]}
          keep="Stay signed in"
          busy={busy}
        />
        {status}
      </div>
    )
  }
  return (
    <div className="mt-4">
      <p>
        {email && `Signed in as ${email}. `}
        <button
          type="button"
          className="text-button"
          aria-disabled={busy}
          onClick={() => run(signOut)}
        >
          Sign out
        </button>
      </p>
      <p className="text-quiet">Signing out keeps your pins on this device and in the cloud.</p>
      {status}
    </div>
  )
}
