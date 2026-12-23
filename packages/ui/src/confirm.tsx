import { type ReactNode, useEffect, useId, useRef, useState } from 'react'

interface Choice {
  label: string
  run: () => void
}

/** A button that asks once more, in place, before it does something that cannot be undone. */
export function Confirm({
  label,
  name = label,
  question,
  choices,
  keep,
  busy = false,
}: {
  label: string
  /** For screen readers, when the label alone does not say what it is about. */
  name?: string
  question: ReactNode
  choices: Choice[]
  keep: string
  busy?: boolean
}) {
  const [asking, setAsking] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const way = useRef<HTMLButtonElement>(null)
  const questionId = useId()
  const wasAsking = useRef(false)

  useEffect(() => {
    if (asking) way.current?.focus()
    else if (wasAsking.current) trigger.current?.focus()
    wasAsking.current = asking
  }, [asking])

  if (!asking) {
    return (
      <button
        ref={trigger}
        type="button"
        className="button danger"
        aria-label={name}
        aria-disabled={busy}
        onClick={() => !busy && setAsking(true)}
      >
        {label}
      </button>
    )
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields, and here are none.
    <div
      role="group"
      aria-label={name}
      aria-describedby={questionId}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        // The browser would close the popup, and the page behind this would go back.
        event.preventDefault()
        event.stopPropagation()
        setAsking(false)
      }}
    >
      <div id={questionId}>{question}</div>
      <div className="mt-2 flex flex-wrap gap-2">
        {choices.map((choice) => (
          <button
            key={choice.label}
            type="button"
            className="button danger"
            aria-disabled={busy}
            onClick={() => {
              if (busy) return
              setAsking(false)
              choice.run()
            }}
          >
            {choice.label}
          </button>
        ))}
        <button ref={way} type="button" className="button" onClick={() => setAsking(false)}>
          {keep}
        </button>
      </div>
    </div>
  )
}
