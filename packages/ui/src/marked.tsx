import type { ReactNode } from 'react'
import { findMatches } from './matches.ts'

/** The text, with the words of the query marked. */
export function Marked({ text, query }: { text: string; query: string }) {
  const parts: ReactNode[] = []
  let end = 0
  for (const match of findMatches(text, query)) {
    if (match.start < end) continue
    parts.push(text.slice(end, match.start))
    parts.push(<mark key={match.start}>{text.slice(match.start, match.end)}</mark>)
    end = match.end
  }
  parts.push(text.slice(end))
  return parts
}
