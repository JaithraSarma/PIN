import { collapse } from './selections.ts'

const WORDS_AT_EACH_END = 8
const splitter = new Intl.Segmenter(undefined, { granularity: 'word' })

function words(text: string): Intl.SegmentData[] {
  return [...splitter.segment(text)].filter((part) => part.isWordLike)
}

// A comma, an ampersand and a hyphen separate the parts of a text fragment.
function encode(text: string): string {
  return encodeURIComponent(text.toWellFormed()).replaceAll('-', '%2D')
}

function opening(line: string): string {
  const last = words(line)[WORDS_AT_EACH_END - 1]
  return last ? line.slice(0, last.index + last.segment.length) : line
}

function closing(line: string): string {
  return line.slice(words(line).at(-WORDS_AT_EACH_END)?.index ?? 0)
}

/**
 * The address of a page with a text fragment, which makes the browser scroll to the text and mark
 * it. `url` is from `cleanUrl`, so a hash in it is the route of a single-page app and stays.
 */
export function passageUrl(url: string, text: string): string {
  const lines = text
    .split(/[\n\r\t]+/)
    .map(collapse)
    .filter((line) => words(line).length > 0)
  const [first] = lines
  const last = lines.at(-1)
  if (first === undefined || last === undefined) return url
  const isShort = lines.length === 1 && words(first).length <= 2 * WORDS_AT_EACH_END
  const target = isShort ? encode(first) : `${encode(opening(first))},${encode(closing(last))}`
  return `${url}${url.includes('#') ? '' : '#'}:~:text=${target}`
}
