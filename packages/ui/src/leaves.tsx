import type { GroqStatus } from '@pin/core/structure'
import type { ReactNode } from 'react'
import type { SyncState } from './sync-section.tsx'

export interface LeavesProps {
  watchedSites: string[]
  groq: GroqStatus
  sync: SyncState
  /** Null when this copy of Pin has no cloud. */
  syncHost: string | null
}

const NO_CONSENT = 'Off: you took back the permission'
const GROQ_NOW: Record<GroqStatus, string> = {
  'no-key': 'Off: no key',
  'no-consent': NO_CONSENT,
  'bad-key': 'Off: Groq refused your key',
  ready: 'On: you saved a key',
  waiting: 'On: you saved a key',
}

function describeSync({ state }: SyncState): string {
  if (state === 'no-consent') return NO_CONSENT
  return state === 'signed-out' ? 'Off: you are not signed in' : 'On: you are signed in'
}

/** Every request that Pin makes, with who receives it. Keep it complete. */
export function Leaves({ watchedSites, groq, sync, syncHost }: LeavesProps) {
  return (
    <>
      <p>Your pins live in this browser. This is every request Pin makes, and who receives it.</p>
      <dl className="mt-3 flex flex-col gap-3.5">
        <Item to="huggingface.co" now="Once, with your first pin or search">
          Downloads the search model. Hugging Face sees your IP address, and nothing about your
          pins.
        </Item>
        <Item
          to="Shops you watch"
          now={watchedSites.length > 0 ? `Now: ${watchedSites.join(', ')}` : 'Now: none'}
        >
          Asks for the watched page about once a day, without your cookies. The shop sees your IP
          address and which page it is.
        </Item>
        <Item to="api.groq.com" now={GROQ_NOW[groq]}>
          Sends the site name and up to 6,000 characters of each new pin's text, to write its title
          and summary. Emails, phone and card numbers, passwords and link parameters are removed
          first, but no filter finds everything. Pages Pin recognises as private are not sent.
        </Item>
        {syncHost ? (
          <>
            <Item to={syncHost} now={describeSync(sync)}>
              Sign-in sends your email address. Sync sends your pins, encrypted with your
              passphrase. The server sees your IP address, how many pins you have, how large they
              are and when they change. It cannot read them.
            </Item>
            <Item to="Public pages" now="Only for pins you make public">
              The title, summary and address of that pin, readable by anyone with the link.
            </Item>
          </>
        ) : (
          <Item to="Sync, public pages" now="Not in this copy of Pin">
            Nothing is sent.
          </Item>
        )}
      </dl>
      <p className="mt-3.5">
        Nothing else. No usage statistics, no crash reports. Pages you open from Pin load as usual.
      </p>
    </>
  )
}

export function Item({ to, now, children }: { to: string; now: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-semibold">{to}</dt>
      <dd>
        {children} <span className="block text-quiet">{now}</span>
      </dd>
    </div>
  )
}
