import { expect, it } from 'vitest'
import { selections, toSelected } from './selections.ts'

it('gives every text once, newest first, whatever its line breaks', () => {
  const pin = { selection: 'new', earlierSelections: ['two  lines\nhere', 'new ', 'old'] }
  expect(selections(pin)).toEqual(['new', 'two  lines\nhere', 'old'])
  expect(selections({ selection: 'two lines here' }, pin)).toEqual(['two lines here', 'new', 'old'])
})

it('reads a pin of the first version, which has at most one', () => {
  expect(selections({ selection: 'one' })).toEqual(['one'])
  expect(selections({ selection: null })).toEqual([])
  expect(selections({ selection: ' \n' })).toEqual([])
})

it('writes one text the way the first version did', () => {
  expect(JSON.stringify(toSelected([]))).toBe('{"selection":null}')
  expect(JSON.stringify(toSelected(['a']))).toBe('{"selection":"a"}')
  expect(toSelected(['a', 'b', 'c'])).toEqual({ selection: 'a', earlierSelections: ['b', 'c'] })
})
