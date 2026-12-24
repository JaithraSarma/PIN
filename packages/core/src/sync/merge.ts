import { selections, toSelected } from '../selections.ts'
import type { Pin, Watch } from '../types.ts'

/** The same text for equal pins, whatever order their fields were written in. */
function canonical(pin: Pin): string {
  return JSON.stringify(pin, (_, value: unknown) => {
    if (value instanceof Int8Array) return Array.from(value)
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
  })
}

/** From an export, and not edited since. Every other copy of the pin is better: see `restorePin`. */
const isUntouched = (pin: Pin) => pin.updatedAt < pin.pinnedAt

function mergeWatch(preferred: Watch, from: Pin): Watch {
  const other = from.watch
  if (!other || isUntouched(from)) return preferred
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
  // Of two untouched copies, the one with more background work is better.
  if (isUntouched(local) && (!isUntouched(remote) || remote.updatedAt >= local.updatedAt)) {
    return remote
  }
  const [localText, remoteText] = [canonical(local), canonical(remote)]
  const localWins =
    local.updatedAt === remote.updatedAt
      ? localText > remoteText
      : local.updatedAt > remote.updatedAt
  const [winner, loser] = localWins ? [local, remote] : [remote, local]
  const watch = winner.watch && mergeWatch(winner.watch, loser)
  const merged = { ...winner, watch }
  if (canonical(merged) === remoteText) return remote
  return { ...merged, updatedAt: Math.max(local.updatedAt, remote.updatedAt) + 1 }
}

/**
 * Two pins of one URL. Every device keeps the same one, or they would delete each other's. It is the
 * one that is not from an export, and then the one made later: a server that brings back a deleted
 * pin must not replace the pin that followed it.
 */
export function collapsePins(a: Pin, b: Pin): { keep: Pin; drop: Pin } {
  let aIsFirst = a.pinnedAt === b.pinnedAt ? a.id < b.id : a.pinnedAt > b.pinnedAt
  if (a.restored !== b.restored) aIsFirst = !a.restored
  const [first, drop] = aIsFirst ? [a, b] : [b, a]
  const texts = selections(first, drop)
  const keep: Pin = {
    ...first,
    watch: first.watch ? mergeWatch(first.watch, drop) : drop.watch,
    shareId: first.shareId ?? drop.shareId,
  }
  if (texts.length > selections(first).length) {
    // Nothing is dropped here, even above the limit for new ones: nobody could be told.
    // The vectors describe the passages without the new texts.
    Object.assign(keep, toSelected(texts), { vectors: null })
  }
  if (canonical(keep) === canonical(first)) return { keep: first, drop }
  return { keep: { ...keep, updatedAt: Math.max(first.updatedAt, drop.updatedAt) + 1 }, drop }
}
