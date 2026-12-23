import '@pin/ui/styles.css'
import { PinDb } from '@pin/core/db'
import { ErrorBoundary } from '@pin/ui/error-boundary'
import { type ReactNode, StrictMode, Suspense, use } from 'react'
import { createRoot } from 'react-dom/client'

const db = new PinDb()
// Live queries say nothing when the database does not open, so the page waits for it here.
const opening = db.open()

function Opened({ render }: { render: (db: PinDb) => ReactNode }) {
  use(opening)
  return render(db)
}

/** Starts one of Pin's own pages. */
export function mount(render: (db: PinDb) => ReactNode): void {
  const root = document.getElementById('root')
  if (!root) throw new Error(`${location.pathname} has no #root`)
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        <Suspense>
          <Opened render={render} />
        </Suspense>
      </ErrorBoundary>
    </StrictMode>,
  )
}
