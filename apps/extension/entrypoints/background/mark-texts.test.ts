// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cpuTime } from '../../../../packages/core/testing/cpu-time.ts'
import { markTexts } from './mark-texts'

const highlights = new Map<string, Set<Range>>()

beforeEach(() => {
  highlights.clear()
  vi.stubGlobal('CSS', { highlights })
  vi.stubGlobal(
    'Highlight',
    class extends Set<Range> {
      constructor(...ranges: Range[]) {
        super(ranges)
      }
    },
  )
  Element.prototype.checkVisibility = function () {
    return this.closest('[hidden]') === null
  }
})
afterEach(() => vi.unstubAllGlobals())

/** What is marked, as the page has it. */
function mark(html: string, ...texts: string[]): string[] {
  document.body.innerHTML = html
  const isMarked = markTexts(location.href, 'pin', texts)
  const ranges = [...(highlights.get('pin') ?? [])]
  expect(isMarked).toBe(ranges.length > 0)
  return ranges.map(String)
}

it('finds each text, whatever its spaces, and leaves the page as it is', () => {
  const html = '<p>Glass is\n   an amorphous&nbsp;solid.</p><p>It never flows.</p>'
  expect(mark(html, 'an amorphous solid', 'never  flows')).toEqual([
    'an amorphous\u00a0solid',
    'never flows',
  ])
  expect(document.body.innerHTML).toBe(html)
})

it('goes across elements, with or without a space between them', () => {
  expect(mark('<p>One <b>two</b>three</p><p>four</p>', 'e twothree\n\nfour')).toEqual([
    'e twothreefour',
  ])
})

it('takes the first match, and passes over one that only lacks a space', () => {
  document.body.innerHTML = ''
  expect(mark('<p>nowhere</p><p>no where</p><p>no where</p>', 'no where')).toEqual(['no where'])
  const [range] = [...(highlights.get('pin') ?? [])]
  expect(range?.startContainer.parentElement).toBe(document.querySelectorAll('p')[1])
})

it('does not count what nobody sees', () => {
  expect(mark('<p hidden>glass</p><p>old <i hidden>x</i>glass</p>', 'old glass')).toHaveLength(1)
  const [range] = [...(highlights.get('pin') ?? [])]
  expect(range?.endContainer.textContent).toBe('glass')
})

it('does nothing when the text is gone', () => {
  expect(mark('<p>Glass</p>', 'sand', ' ')).toEqual([])
})

it('finds what the page shows in capitals, and takes the same case first', () => {
  const capitals = '<h2 style="text-transform: uppercase">Οδός Glass \u0130 here</h2>'
  expect(mark(capitals, 'ΟΔΌΣ GLASS', 'HERE')).toEqual(['Οδός Glass', 'here'])
  mark('<h1>GLASS</h1><p>glass</p>', 'glass')
  const [range] = [...(highlights.get('pin') ?? [])]
  expect(range?.startContainer.parentElement?.tagName).toBe('P')
})

it.each([
  ['a log with many near matches', `${'init done\n'.repeat(200_000)}in it`, 'in it', true],
  ['matches that fail only at their end', 'a'.repeat(400_000), `${'a'.repeat(9_999)} a`, false],
  ['long gaps', `a${' '.repeat(2_000)}`.repeat(1_000), `${'a '.repeat(900)}aa`, false],
])('is quick on %s in one text node', (_, content, text, isThere) => {
  document.body.textContent = content
  let isMarked: boolean | undefined
  const time = cpuTime(() => {
    isMarked = markTexts(location.href, 'pin', [text])
  })
  expect(isMarked).toBe(isThere)
  expect(time).toBeLessThan(3_000)
})

it('takes earlier marks away', () => {
  expect(mark('<p>Glass</p>', 'Glass')).toHaveLength(1)
  expect(mark('<p>Glass</p>')).toEqual([])
})

it('does nothing when the tab has moved on to another page', () => {
  document.body.innerHTML = '<p>Glass</p>'
  expect(markTexts('https://example.com/other', 'pin', ['Glass'])).toBe(false)
  expect(highlights.size).toBe(0)
})
