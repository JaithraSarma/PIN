import { selections } from '../selections.ts'
import { EMBEDDING_DIM, type Pin, type WatchKind } from '../types.ts'
import { chunks } from './passages.ts'

export interface Filters {
  hostname?: string
  /** Inclusive range of `pinnedAt`. */
  from?: number
  to?: number
  watch?: WatchKind
}

export interface SearchResult {
  pin: Pin
  score: number
  /** Worked out when read, because only the first few results are shown. */
  readonly passage: string
  /** Nothing matched closely, and this is among the nearest. All results are weak or none is. */
  isWeak: boolean
}

// Cosine similarities. docs/adr/0007 has the measurements behind them.
const SEARCH_FLOOR = 0.6
const WEAK_FLOOR = 0.55
const MAX_WEAK = 3
const RELATED_FLOOR = 0.4
const MAX_RELATED = 5
/** Added when every word of the query is in the title. */
const KEYWORD_BONUS = 0.2

const COMMON_WORDS = new Set(
  (
    'a about an and are as at be by can do does for from how i in is it its me my of on or that the this ' +
    'to was what when where which who why will with you'
  ).split(' '),
)

interface Found {
  pin: Pin
  score: number
  /** The passage nearest in meaning, or null when only words matched. */
  best: number | null
}

/**
 * With no query, every pin that passes the filters, newest first. When nothing matches closely, the
 * few nearest pins, marked as weak.
 */
export function search(
  query: string,
  pins: Pin[],
  queryVector: Int8Array | null,
  filters: Filters = {},
): SearchResult[] {
  const candidates = pins.filter((pin) => passes(pin, filters))
  const words = keywords(query)
  if (words.length === 0) {
    return candidates
      .sort((a, b) => b.pinnedAt - a.pinnedAt)
      .map((pin) => ({
        pin,
        score: 0,
        get passage() {
          return chunks(pin, 1)[0] ?? ''
        },
        isWeak: false,
      }))
  }

  const close: Found[] = []
  const weak: Found[] = []
  for (const pin of candidates) {
    const match = matchKeywords(pin, words)
    const nearby = queryVector && pin.vectors ? nearest(queryVector, pin.vectors) : null
    const near = nearby && nearby.similarity >= SEARCH_FLOOR ? nearby : null
    if (match.share <= 0.5 && !near) {
      if (nearby && nearby.similarity >= WEAK_FLOOR) {
        weak.push({ pin, score: nearby.similarity, best: nearby.index })
      }
      continue
    }
    // A pin found by its words alone counts as just similar enough, whether or not it has vectors.
    const score = (near?.similarity ?? SEARCH_FLOOR) + KEYWORD_BONUS * match.strength
    close.push({ pin, score, best: near?.index ?? null })
  }
  const isWeak = close.length === 0
  return (isWeak ? weak : close)
    .sort((a, b) => b.score - a.score || b.pin.pinnedAt - a.pin.pinnedAt)
    .slice(0, isWeak ? MAX_WEAK : undefined)
    .map(({ pin, score, best }) => ({
      pin,
      score,
      get passage() {
        const texts = chunks(pin)
        return texts[best ?? mostMatches(texts, words)] ?? ''
      },
      isWeak,
    }))
}

/**
 * The pins closest in meaning to this one, nearest first. What all pins have in common is taken
 * away first: otherwise any two short pins, or two in the same foreign language, look related.
 */
export function related(pin: Pin, pins: Pin[]): Pin[] {
  if (!pin.vectors) return []
  const directions = new Map<Pin, Float32Array>()
  const common = new Float32Array(EMBEDDING_DIM)
  for (const each of pins) {
    if (!each.vectors) continue
    const unit = direction(each.vectors)
    directions.set(each, unit)
    add(common, unit, 0)
  }
  for (let i = 0; i < EMBEDDING_DIM; i++) common[i] = (common[i] as number) / directions.size
  const target = toUnit(direction(pin.vectors).map((x, i) => x - (common[i] as number)))
  const targetCommon = dot(target, common, 0)
  const commonSquared = dot(common, common, 0)
  const found: { pin: Pin; similarity: number }[] = []
  for (const [other, unit] of directions) {
    if (other.id === pin.id) continue
    // The cosine between target and unit minus common, multiplied out to save an array per pin.
    const length = Math.sqrt(1 - 2 * dot(unit, common, 0) + commonSquared) || 1
    const similarity = (dot(target, unit, 0) - targetCommon) / length
    if (similarity >= RELATED_FLOOR) found.push({ pin: other, similarity })
  }
  return found
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, MAX_RELATED)
    .map((entry) => entry.pin)
}

function passes(pin: Pin, { hostname, from, to, watch }: Filters): boolean {
  return (
    (hostname === undefined || pin.hostname === hostname) &&
    (from === undefined || pin.pinnedAt >= from) &&
    (to === undefined || pin.pinnedAt <= to) &&
    (watch === undefined || pin.watch?.kind === watch)
  )
}

/**
 * One pattern per word. Each matches the start of a word, so results appear while typing. A single
 * letter, such as what is left of "C++", would match far too much that way and must stand alone.
 */
export function keywords(query: string): RegExp[] {
  const all = [
    ...new Set(
      query
        .toLowerCase()
        .replace(/['’]s(?![\p{L}\p{N}])/gu, '')
        .match(/[\p{L}\p{M}\p{N}]+/gu),
    ),
  ]
  const telling = all.filter((word) => !COMMON_WORDS.has(word))
  return (telling.length > 0 ? telling : all).map(
    (word) =>
      new RegExp(
        `(?<![\\p{L}\\p{N}])${word}${word.length === 1 ? '(?![\\p{L}\\p{N}])' : ''}`,
        'iu',
      ),
  )
}

/** `share` is how many of the words occur at all. `strength` counts words outside the title half. */
function matchKeywords(pin: Pin, words: RegExp[]): { share: number; strength: number } {
  const heading = [pin.title, pin.hostname, ...pin.entities.map((e) => e.name)].join('\n')
  const body = [pin.summary, ...selections(pin), pin.text]
  let share = 0
  let strength = 0
  for (const word of words) {
    if (word.test(heading)) {
      share += 1
      strength += 1
    } else if (body.some((text) => word.test(text))) {
      share += 1
      strength += 0.5
    }
  }
  return { share: share / words.length, strength: strength / words.length }
}

function mostMatches(texts: string[], words: RegExp[]): number {
  const counts = texts.map((text) => words.filter((word) => word.test(text)).length)
  return counts.indexOf(Math.max(...counts))
}

function nearest(query: Int8Array, vectors: Int8Array): { index: number; similarity: number } {
  let index = 0
  let best = Number.NEGATIVE_INFINITY
  for (let offset = 0; offset < vectors.length; offset += EMBEDDING_DIM) {
    const product = dot(query, vectors, offset)
    if (product > best) {
      best = product
      index = offset / EMBEDDING_DIM
    }
  }
  return { index, similarity: best / (127 * 127) }
}

/** The mean of the vectors, scaled to length one. */
function direction(vectors: Int8Array): Float32Array {
  const sum = new Float32Array(EMBEDDING_DIM)
  for (let offset = 0; offset < vectors.length; offset += EMBEDDING_DIM) add(sum, vectors, offset)
  return toUnit(sum)
}

function toUnit(vector: Float32Array): Float32Array {
  const length = Math.sqrt(dot(vector, vector, 0)) || 1
  return vector.map((x) => x / length)
}

function add(sum: Float32Array, vectors: Int8Array | Float32Array, offset: number): void {
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    sum[i] = (sum[i] as number) + (vectors[offset + i] as number)
  }
}

function dot(a: Int8Array | Float32Array, b: Int8Array | Float32Array, offset: number): number {
  let sum = 0
  for (let i = 0; i < EMBEDDING_DIM; i++) sum += (a[i] as number) * (b[offset + i] as number)
  return sum
}
