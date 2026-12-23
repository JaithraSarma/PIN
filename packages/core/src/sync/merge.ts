import type { Pin, Watch } from '../types.ts'

/** The same text for equal pins, whatever order their fields were written in. */
function canonical(pin: Pin): string {
  return JSON.stringify(pin, (_, value: unknown) => {
    if (value instanceof Int8Array) return Array.from(value)
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
  })
}

function mergeWatch(preferred: Watch, other: Watch): Watch {
  if (preferred.id === other.id) {
    return preferred.state === 'armed' && other.state === 'fired' ? other : preferred
  }
  return other.armedAt > preferred.armedAt ? other : preferred
}

/**
 * Returns `remote` itself when that is the outcome. Anything else has a higher `updatedAt` than
 * both sides and has to be pushed.
 */
export function mergePin(local: Pin, remote: Pin): Pin {
  const [localText, remoteText] = [canonical(local), canonical(remote)]
  const localWins =
    local.updatedAt === remote.updatedAt
      ? localText > remoteText
      : local.updatedAt > remote.updatedAt
  const [winner, loser] = localWins ? [local, remote] : [remote, local]
  const watch = winner.watch && loser.watch ? mergeWatch(winner.watch, loser.watch) : winner.watch
  const merged = { ...winner, watch }
  if (canonical(merged) === remoteText) return remote
  return { ...merged, updatedAt: Math.max(local.updatedAt, remote.updatedAt) + 1 }
}

/**
 * Two pins of one URL. Every device keeps the same one, or they would delete each other's. It is the
 * one made later: a server that brings back a deleted pin must not replace the pin that followed it.
 */
export function collapsePins(a: Pin, b: Pin): { keep: Pin; drop: Pin } {
  const aIsLater = a.pinnedAt === b.pinnedAt ? a.id < b.id : a.pinnedAt > b.pinnedAt
  const [first, drop] = aIsLater ? [a, b] : [b, a]
  const keep: Pin = {
    ...first,
    watch:
      first.watch && drop.watch ? mergeWatch(first.watch, drop.watch) : first.watch || drop.watch,
    shareId: first.shareId ?? drop.shareId,
    selection: first.selection ?? drop.selection,
  }
  if (canonical(keep) === canonical(first)) return { keep: first, drop }
  return { keep: { ...keep, updatedAt: Math.max(first.updatedAt, drop.updatedAt) + 1 }, drop }
}
