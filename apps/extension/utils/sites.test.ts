import { expect, it } from 'vitest'
import { parseSite } from './sites'

it.each([
  ['example.com', 'example.com'],
  [' https://www.example.com:8080/a?b ', 'example.com'],
  ['*.example.com', 'example.com'],
  ['https://*.example.com/*', 'example.com'],
  ['*.www.example.com.', 'example.com'],
  ['bücher.example', 'xn--bcher-kva.example'],
  ['192.168.0.1', '192.168.0.1'],
])('reads %s', (input, site) => {
  expect(parseSite(input)).toBe(site)
})

// Browsers refuse a script whose patterns contain one of these, and then nothing is captured.
it.each(['', '*', '*.', 'shop.*', 'a.*.example', '*shop.example', 'http://[::1]/', 'two words'])(
  'refuses "%s"',
  (input) => {
    expect(parseSite(input)).toBeNull()
  },
)
