import { type Filters, type SearchResult, search } from '@pin/core/search'
import type { Pin } from '@pin/core/types'
import { useEffect, useMemo, useState } from 'react'

const PAUSE_MS = 180

/** Null when there is no model, and then only words count. */
export type EmbedQuery = (query: string) => Promise<Int8Array | null>

export interface Search {
  /** What the results are for. Empty while they are simply the list. */
  query: string
  results: SearchResult[]
  /** Whether the results also take the meaning into account. */
  meaning: 'waiting' | 'ready' | 'none'
}

/** Results by word come first and are refined once the query has a vector. */
export function useSearch(pins: Pin[], typed: string, filters: Filters, embed: EmbedQuery): Search {
  // One letter finds whole words only, which looks like losing everything while you type.
  const wanted = [...typed.trim()].length > 1 ? typed.trim() : ''
  const [settled, setSettled] = useState(wanted)
  const [answer, setAnswer] = useState<{ query: string; vector: Int8Array | null } | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => setSettled(wanted), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [wanted])

  useEffect(() => {
    if (!settled) return
    let isLatest = true
    embed(settled).then((vector) => {
      if (isLatest) setAnswer({ query: settled, vector })
    })
    return () => {
      isLatest = false
    }
  }, [settled, embed])

  const query = wanted && settled
  const vector = answer?.query === query ? answer.vector : undefined
  const results = useMemo(
    () => search(query, pins, vector ?? null, filters),
    [query, pins, vector, filters],
  )
  return {
    query,
    results,
    meaning: vector === undefined ? 'waiting' : vector ? 'ready' : 'none',
  }
}
