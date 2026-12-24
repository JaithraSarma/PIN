import { expect, it } from 'vitest'
import { selections, toSelected } from './selections.ts'

it('gives every text once, newest first, whatever its line breaks', () => {
  const pin = { selection: 'new', selectedTexts: ['two  lines\nhere', 'new ', 'old'] }
  expect(selections(pin)).toEqual(['new', 'two  lines\nhere', 'old'])
  expect(selections({ selection: 'two lines here' }, pin)).toEqual(['two lines here', 'new', 'old'])
})

it('reads a pin of the first version, which has at most one', () => {
  expect(selections({ selection: 'one' })).toEqual(['one'])
  expect(selections({ selection: null })).toEqual([])
  expect(selections({ selection: ' \n' })).toEqual([])
})

it('writes all texts to the new field, which the first version keeps but does not know', () => {
  expect(JSON.stringify(toSelected([]))).toBe('{"selection":null}')
  expect(JSON.stringify(toSelected(['a']))).toBe('{"selection":"a","selectedTexts":["a"]}')
  expect(toSelected(['a', 'b', 'c'])).toEqual({ selection: 'a', selectedTexts: ['a', 'b', 'c'] })
})

it('loses nothing when a device with the first version pins another text', () => {
  const synced = toSelected(['BBB', 'AAA'])
  expect(selections({ ...synced, selection: 'CCC' })).toEqual(['CCC', 'BBB', 'AAA'])
  expect(selections({ ...toSelected(['AAA']), selection: 'BBB' })).toEqual(['BBB', 'AAA'])
})
