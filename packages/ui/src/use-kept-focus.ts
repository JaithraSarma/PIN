import { useEffect, useRef } from 'react'

/**
 * For a section whose controls replace each other. When the focused one goes, the section takes the
 * focus, so that the keyboard goes on from there and not from the top of the page. Give the section
 * tabIndex -1.
 */
export function useKeptFocus() {
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    const element = section.current
    if (!element) return
    let last: Node | null = null
    const onFocus = (event: FocusEvent) => {
      last = event.target as Node
    }
    // What was pressed may go long after the click, when the database has changed.
    const observer = new MutationObserver(() => {
      if (!last || last.isConnected || document.activeElement !== document.body) return
      element.focus({ preventScroll: true })
    })
    element.addEventListener('focusin', onFocus)
    observer.observe(element, { childList: true, subtree: true })
    return () => {
      element.removeEventListener('focusin', onFocus)
      observer.disconnect()
    }
  }, [])
  return section
}
