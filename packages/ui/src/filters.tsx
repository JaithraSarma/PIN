import type { Filters as SearchFilters } from '@pin/core/search'
import type { Pin, WatchKind } from '@pin/core/types'
import { useMemo } from 'react'
import { site } from './format.ts'

const DAY = 24 * 60 * 60 * 1000
const PERIODS = [
  { days: 7, label: 'Past week' },
  { days: 31, label: 'Past month' },
  { days: 366, label: 'Past year' },
]
const WATCHES: Record<WatchKind, string> = {
  price: 'Price watches',
  availability: 'Stock watches',
  event: 'Date watches',
}

export interface Choice {
  hostname: string
  days: number
  watch: WatchKind | ''
}
export const EVERYTHING: Choice = { hostname: '', days: 0, watch: '' }

export function toFilters({ hostname, days, watch }: Choice): SearchFilters {
  return {
    ...(hostname && { hostname }),
    ...(days && { from: new Date().setHours(0, 0, 0, 0) - days * DAY }),
    ...(watch && { watch }),
  }
}

export function Filters({
  pins,
  choice,
  onChange,
}: {
  pins: Pin[]
  choice: Choice
  onChange: (choice: Choice) => void
}) {
  const hostnames = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { hostname } of pins) counts.set(hostname, (counts.get(hostname) ?? 0) + 1)
    // Its last pin may have been deleted while it was chosen.
    if (choice.hostname && !counts.has(choice.hostname)) counts.set(choice.hostname, 0)
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [pins, choice.hostname])

  return (
    <div className="mt-1.5 flex flex-wrap gap-x-3">
      <select
        className="filter"
        aria-label="Site"
        value={choice.hostname}
        onChange={(event) => onChange({ ...choice, hostname: event.target.value })}
      >
        <option value="">Any site</option>
        {hostnames.map(([hostname, count]) => (
          <option key={hostname} value={hostname}>
            {site({ hostname })} ({count})
          </option>
        ))}
      </select>
      <select
        className="filter"
        aria-label="Time"
        value={choice.days}
        onChange={(event) => onChange({ ...choice, days: Number(event.target.value) })}
      >
        <option value={0}>Any time</option>
        {PERIODS.map(({ days, label }) => (
          <option key={days} value={days}>
            {label}
          </option>
        ))}
      </select>
      <select
        className="filter"
        aria-label="Watch"
        value={choice.watch}
        onChange={(event) => onChange({ ...choice, watch: event.target.value as Choice['watch'] })}
      >
        <option value="">All pins</option>
        {Object.entries(WATCHES).map(([kind, label]) => (
          <option key={kind} value={kind}>
            {label}
          </option>
        ))}
      </select>
    </div>
  )
}
