import { expect, it } from 'vitest'
import { passageUrl } from './passage-url.ts'

const url = 'https://example.com/a?b=1'

it('names a short text in full, with everything encoded that has a meaning in there', () => {
  expect(passageUrl(url, ' A well-known,  50% & more ')).toBe(
    `${url}#:~:text=A%20well%2Dknown%2C%2050%25%20%26%20more`,
  )
})

it('names only the ends of a long text', () => {
  const words = Array.from({ length: 40 }, (_, i) => `w${i}`)
  expect(passageUrl(url, words.join(' '))).toBe(
    `${url}#:~:text=${words.slice(0, 8).join('%20')},${words.slice(-8).join('%20')}`,
  )
})

it('names both ends of a text with several lines, because a browser looks for one within a block', () => {
  expect(passageUrl(url, '•\nTitle\n\nmiddle\nThe end.')).toBe(`${url}#:~:text=Title,The%20end.`)
})

it('cuts a language without spaces between words too', () => {
  const link = passageUrl(url, '玻璃是一种非晶态固体'.repeat(50))
  expect(link.length).toBeLessThan(600)
  expect(link).toContain(':~:text=%E7%8E%BB%E7%92%83')
})

it('keeps a route in the address', () => {
  expect(passageUrl('https://example.com/#/notes', 'x')).toBe(
    'https://example.com/#/notes:~:text=x',
  )
})

it('is the plain address when there is no word to look for', () => {
  expect(passageUrl(url, ' … ')).toBe(url)
  // The first version could cut an emoji in half.
  expect(passageUrl(url, 'end \ud83d')).toBe(`${url}#:~:text=end%20%EF%BF%BD`)
})
