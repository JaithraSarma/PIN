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
  passage: string
}

// Cosine similarity. The model gives unrelated texts well above zero; docs/adr/0007 has the numbers.
const SEARCH_FLOOR = 0.55
const RELATED_FLOOR = 0.62
const MAX_RELATED = 5
/** Added when every word of the query is in the title. */
const KEYWORD_BONUS = 0.2

const COMMON_WORDS = new Set(
  (
    'a about an and are as at be by can do does for from how i in is it its me my of on or that the this ' +
    'to was what when where which who why will with you'
  ).split(' '),
)

/** With no query, every pin that passes the filters, newest first. */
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
      .map((pin) => ({ pin, score: 0, passage: chunks(pin)[0] ?? '' }))
  }

  const found: { pin: Pin; score: number; best: number | null }[] = []
  for (const pin of candidates) {
    const match = matchKeywords(pin, words)
    const nearby = queryVector && pin.vectors ? nearest(queryVector, pin.vectors) : null
    const near = nearby && nearby.similarity >= SEARCH_FLOOR ? nearby : null
    if (match.share <= 0.5 && !near) continue
    // A pin found by its words alone counts as just similar enough, whether or not it has vectors.
    const score = (near?.similarity ?? SEARCH_FLOOR) + KEYWORD_BONUS * match.strength
    found.push({ pin, score, best: near?.index ?? null })
  }
  return found
    .sort((a, b) => b.score - a.score || b.pin.pinnedAt - a.pin.pinnedAt)
    .map(({ pin, score, best }) => {
      const texts = chunks(pin)
      return { pin, score, passage: texts[best ?? mostMatches(texts, words)] ?? '' }
    })
}

/** The pins closest in meaning to this one, nearest first. */
export function related(pin: Pin, pins: Pin[]): Pin[] {
  if (!pin.vectors) return []
  const target = direction(pin.vectors)
  const found: { pin: Pin; similarity: number }[] = []
  for (const other of pins) {
    if (other.id === pin.id || !other.vectors) continue
    const similarity = dot(target, direction(other.vectors), 0)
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
  const body = [pin.summary, pin.selection, pin.text]
  let share = 0
  let strength = 0
  for (const word of words) {
    if (word.test(heading)) {
      share += 1
      strength += 1
    } else if (body.some((text) => text && word.test(text))) {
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
  for (let offset = 0; offset < vectors.length; offset += EMBEDDING_DIM) {
    for (let i = 0; i < EMBEDDING_DIM; i++) {
      sum[i] = (sum[i] as number) + (vectors[offset + i] as number)
    }
  }
  const length = Math.sqrt(dot(sum, sum, 0)) || 1
  return sum.map((x) => x / length)
}

function dot(a: Int8Array | Float32Array, b: Int8Array | Float32Array, offset: number): number {
  let sum = 0
  for (let i = 0; i < EMBEDDING_DIM; i++) sum += (a[i] as number) * (b[offset + i] as number)
  return sum
}
