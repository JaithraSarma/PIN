import type { Pin } from '@pin/core/types'
import { useState } from 'react'
import { Confirm } from './confirm.tsx'
import { type Result, useAction } from './use-action.ts'
import { useKeptFocus } from './use-kept-focus.ts'

export type Sharing =
  | { state: 'signed-out' }
  | {
      state: 'ready'
      /** Also gives the link of a page that exists already. */
      share: (pinId: string) => Promise<{ ok: true; url: string } | { ok: false; reason: string }>
      unshare: (pinId: string) => Promise<Result>
    }

export function ShareSection({
  pin,
  sharing,
  settingsUrl,
}: {
  pin: Pin
  sharing: Sharing
  settingsUrl: string
}) {
  const section = useKeptFocus()
  return (
    <section ref={section} tabIndex={-1} aria-label="Share" className="outline-none">
      {sharing.state === 'signed-out' ? (
        <p>
          A public page needs an account. <a href={`${settingsUrl}#sync`}>Sign in</a>
        </p>
      ) : (
        <PublicPage pin={pin} sharing={sharing} />
      )}
    </section>
  )
}

function PublicPage({ pin, sharing }: { pin: Pin; sharing: Extract<Sharing, { state: 'ready' }> }) {
  const { busy, message, run } = useAction()
  const [link, setLink] = useState<string | null>(null)

  const copy = () =>
    run(async () => {
      const result = await sharing.share(pin.id)
      if (!result.ok) return result
      setLink(result.url)
      try {
        await navigator.clipboard.writeText(result.url)
        return { ok: true, notice: 'Link copied.' }
      } catch (error) {
        console.warn('The browser did not let Pin copy', error)
        return { ok: true, notice: 'Copy the link above.' }
      }
    })
  const remove = () =>
    run(async () => {
      const result = await sharing.unshare(pin.id)
      if (result.ok) setLink(null)
      return result
    }, 'The public page is gone.')

  return (
    <>
      <p>
        {pin.shareId
          ? 'This pin has a public page. Anyone with the link sees its title, summary and address.'
          : 'A public page shows the title, summary and address to anyone with the link. It does not show the passage or the text.'}
      </p>
      {link && (
        <p className="mt-2">
          <a href={link} target="_blank" rel="noreferrer">
            {link}
          </a>
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="button" aria-disabled={busy} onClick={copy}>
          {pin.shareId ? 'Copy the link' : 'Make a public page'}
        </button>
        {pin.shareId && (
          <Confirm
            label="Remove the public page"
            question="Remove the public page? Its link stops working for everyone."
            choices={[{ label: 'Remove it', run: remove }]}
            keep="Keep it"
            busy={busy}
          />
        )}
      </div>
      <p role="status" className="mt-2">
        {message}
      </p>
    </>
  )
}
