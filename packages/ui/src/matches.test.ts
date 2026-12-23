import { describe, expect, it } from 'vitest'
import { findMatches, splitAtMatch } from './matches.ts'

const found = (text: string, query: string) =>
  findMatches(text, query).map(({ start, end }) => text.slice(start, end))

describe('findMatches', () => {
  it('marks whole words from their beginning, whatever the case', () => {
    expect(found('Glass windows and a fibreglass boat', 'WINDOW glass')).toEqual([
      'Glass',
      'windows',
    ])
  })
  it('marks German words to their end', () => {
    expect(found('Größere Flecken', 'größ')).toEqual(['Größere'])
  })
  it('does not mark the rest of a sentence that has no spaces', () => {
    expect(found('昭和三十年に開いた店', '昭和')).toEqual(['昭和'])
  })
  it('marks nothing for an empty query', () => {
    expect(findMatches('Glass', '  ')).toEqual([])
  })
})

describe('splitAtMatch', () => {
  it('cuts where most of the words stand together, not at the first one', () => {
    const passage = `Glass is old. ${'Filler text. '.repeat(30)}The thick glass of a window.`
    const split = splitAtMatch(passage, 'window glass')
    expect(split?.after).toBe('glass of a window.')
    expect(split?.before.endsWith('The thick')).toBe(true)
  })
  it('is null when the passage was found by its meaning', () => {
    expect(splitAtMatch('Panes are uneven.', 'glass')).toBeNull()
  })
})
