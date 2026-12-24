import type { SearchResult } from '@pin/core/search'
import type { Pin } from '@pin/core/types'
import { useState } from 'react'
import { DataLinks } from './data-links.tsx'
import { Entry } from './pin-entry.tsx'
import { type Result, useAction } from './use-action.ts'

const EXAMPLE_QUERY = 'old window glass'
const EXAMPLE: Pin = {
  id: 'example',
  url: 'https://example.com/',
  hostname: 'materials.example',
  title: 'Does glass flow?',
  summary: '',
  entities: [],
  text: '',
  selection: null,
  source: 'page',
  why: null,
  pinnedAt: new Date(new Date().getFullYear() - 1, 10, 3).getTime(),
  updatedAt: 0,
  structured: 'local',
  product: null,
  eventAt: null,
  suggestedWatch: null,
  watch: null,
  shareId: null,
  vectors: null,
}
const EXAMPLE_RESULT: SearchResult = {
  pin: EXAMPLE,
  score: 1,
  isWeak: false,
  passage:
    'People often say that old window glass is thicker at the bottom because it has flowed. It has not. The panes were uneven when they were made.',
}

/** One screen and one decision: whether Pin may save pages by itself. */
export function Onboarding({
  settingsUrl,
  startCapture,
  stopCapture,
}: {
  settingsUrl: string
  /** Must be the first thing that the click does, because the browser asks for permission. */
  startCapture: () => Promise<Result>
  stopCapture: () => Promise<Result>
}) {
  const { busy, message, run } = useAction()
  const [chosen, setChosen] = useState<'automatic' | 'by-hand' | null>(null)
  const choose = async (choice: 'automatic' | 'by-hand') => {
    if (busy) return
    const answer = run(choice === 'automatic' ? startCapture : stopCapture)
    setChosen(null)
    if ((await answer).ok) setChosen(choice)
  }

  return (
    <>
      {/* An example, not a control. */}
      <aside aria-label="Example of a search">
        <div className="cloth">
          <div className="page axis pt-8 pb-6">
            <p className="side wordmark">Pin</p>
            <p className="query-field text-[20px] leading-8">{EXAMPLE_QUERY}</p>
          </div>
        </div>
        <ul inert className="pt-3">
          <Entry result={EXAMPLE_RESULT} query={EXAMPLE_QUERY} />
        </ul>
      </aside>
      <main className="page axis stack pt-8 pb-4">
        <div className="max-w-[60ch]">
          <h1 className="text-[24px] leading-[31px] font-bold">
            Pin a page now, find it later by what you remember of it
          </h1>
          <p className="mt-3">
            Right-click a page and choose "Pin this page", or use the Pin button in the toolbar. If
            you select text first, Pin keeps that passage and highlights it on the page. Your pins
            stay in this browser. There is no account to make.
          </p>
          <h2 className="mt-7 text-[17px] font-bold">Should Pin also save pages by itself?</h2>
          <p className="mt-2">
            It would save pages you spend real time on. This is experimental: in our hardest test, 8
            of the 22 pages it saved were not worth keeping. You can throw those away with one
            click.
          </p>
          <p className="mt-2">
            Your browser will ask to give Pin access to every site. Pin skips pages it recognises as
            mail, banking, health, sign-in or checkout, and never runs in private windows.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              className={chosen === 'automatic' ? 'button main-action' : 'button'}
              aria-pressed={chosen === 'automatic'}
              aria-disabled={busy}
              onClick={() => choose('automatic')}
            >
              Save pages by itself
            </button>
            <button
              type="button"
              className={chosen === 'by-hand' ? 'button main-action' : 'button'}
              aria-pressed={chosen === 'by-hand'}
              aria-disabled={busy}
              onClick={() => choose('by-hand')}
            >
              Only when I pin them
            </button>
          </div>
          <p role="status" className="mt-3 font-semibold">
            {chosen === 'automatic' &&
              'Automatic pinning is on. Tabs that are open now count after a reload. You can close this page.'}
            {chosen === 'by-hand' &&
              'Pin saves only what you pin. You can change this in the settings. You can close this page.'}
            {message}
          </p>
          <p className="mt-5">
            <a href={`${settingsUrl}#leaves`} target="_blank" rel="noopener">
              What leaves your device
            </a>
          </p>
        </div>
      </main>
      <DataLinks settingsUrl={settingsUrl} />
    </>
  )
}
