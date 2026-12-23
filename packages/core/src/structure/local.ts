import type { PageExtract, Pin } from '../types.ts'

export type Structured = Pick<Pin, 'title' | 'summary' | 'entities'>

export const MAX_TITLE_CHARS = 90
export const MAX_SUMMARY_CHARS = 240
const EMOJI = /[\p{Emoji_Presentation}\p{Regional_Indicator}]|\p{Extended_Pictographic}\uFE0F/gu

export function hasEmoji(text: string): boolean {
  return text.search(EMOJI) >= 0
}

function tidy(text: string): string {
  return text.replace(EMOJI, '').replace(/\s+/g, ' ').trim()
}

function shorten(text: string, limit: number): string {
  if (text.length <= limit) return text
  const cut = text.slice(0, limit)
  const space = cut.lastIndexOf(' ')
  // Without a space near the end this is one long word, or a language that does not use them.
  const end = space > limit / 2 ? space : limit - 1
  return `${cut.slice(0, end).replace(/[\s\p{P}\uD800-\uDBFF]+$/u, '')}…`
}

function letters(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

/** "How glass works | Materials" becomes "How glass works" when the site is called Materials. */
function withoutSiteName(title: string, { siteName, url }: PageExtract): string {
  const host = new URL(url).hostname.replace(/^www\./, '')
  const siteNames = [siteName ?? '', host, ...host.split('.').slice(0, -1)].map(letters)
  const isSite = (part: string) => letters(part) !== '' && siteNames.includes(letters(part))

  const parts = title.split(/(\s+[|\-–—·•:»]\s+|:\s+)/) // odd items are the separators
  if (parts.length < 3) return title
  if (isSite(parts.at(-1) ?? '')) return parts.slice(0, -2).join('')
  if (isSite(parts[0] ?? '')) return parts.slice(2).join('')
  return title
}

function firstSentences(text: string): string {
  let summary = ''
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(
    text,
  )) {
    if (summary && (summary + segment).trim().length > MAX_SUMMARY_CHARS) break
    summary += segment
  }
  return shorten(summary.trim(), MAX_SUMMARY_CHARS)
}

/** Title, summary and entities from what the page says about itself. Needs no model or network. */
export function structureLocally(page: PageExtract): Structured {
  const title = tidy(withoutSiteName(page.title, page)) || new URL(page.url).hostname
  // Headings, bylines and captions are short lines without a full stop.
  const prose = page.text.split('\n').filter((line) => /[.!?。！？]["'”’)]*$/.test(line.trim()))
  const description = tidy(page.description)
  const summary = letters(description) === letters(title) ? '' : description
  return {
    title: shorten(title, MAX_TITLE_CHARS),
    summary: firstSentences(summary || tidy(prose.join(' ')) || tidy(page.text.slice(0, 1000))),
    entities: page.product ? [{ type: 'product', name: tidy(page.product.name) }] : [],
  }
}
