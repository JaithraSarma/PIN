import { keywords } from '@pin/core/search'

export interface Match {
  start: number
  end: number
  /** Which word of the query it is. */
  word: number
}

// Scripts without capital letters are often written without spaces, so there the rest of the "word"
// may be the rest of the sentence.
const REST_OF_WORD = '(?:(?!\\p{Lo})[\\p{L}\\p{M}\\p{N}])*'

/** Where the words of the query occur, up to the end of each word. */
export function findMatches(text: string, query: string): Match[] {
  if (!query.trim()) return []
  return keywords(query)
    .flatMap((pattern, word) =>
      Array.from(
        text.matchAll(new RegExp(pattern.source + REST_OF_WORD, 'giu')),
        ({ index, 0: found }) => ({ start: index, end: index + found.length, word }),
      ),
    )
    .sort((a, b) => a.start - b.start || b.end - a.end)
}

const LINES = 170 // characters that are visible after the match
const BEFORE = 90

/** The part of a passage where most of the words stand together, cut in two at the first of them. */
export function splitAtMatch(
  passage: string,
  query: string,
): { start: number; before: string; after: string } | null {
  const matches = findMatches(passage, query)
  let start = -1
  let most = 0
  for (const [i, match] of matches.entries()) {
    const near = new Set<number>()
    for (let j = i; j < matches.length; j++) {
      const other = matches[j]
      if (!other || other.start > match.start + LINES) break
      near.add(other.word)
    }
    if (near.size > most) {
      most = near.size
      start = match.start
    }
  }
  if (start < 0) return null
  return {
    start,
    before: passage.slice(Math.max(0, start - BEFORE), start).trimEnd(),
    after: passage.slice(start, start + 3 * LINES),
  }
}
