import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { cleanUrl, shareUrl } from './index.ts'

describe('cleanUrl', () => {
  it.each([
    ['https://user:pw@Example.com/A', 'https://example.com/A'],
    ['https://example.com/a#section-2', 'https://example.com/a'],
    ['https://example.com/a?#', 'https://example.com/a'],
    ['https://example.com/a?utm_source=x&UTM_Medium=y&gclid=1&fbclid=2', 'https://example.com/a'],
    ['https://example.com/a?id=1&utm_source=x&page=2', 'https://example.com/a?id=1&page=2'],
    ['http://example.com:80/', 'http://example.com/'],
    ['https://example.com/???b=1', 'https://example.com/???b=1'],
    ['https://example.com/?utm_source=x&?b=1', 'https://example.com/??b=1'],
  ])('%s becomes %s', (raw, clean) => {
    expect(cleanUrl(raw)).toBe(clean)
  })

  it.each([
    'https://example.com/app#/items/1',
    'https://example.com/app#!/items/1',
    'https://example.com/watch?v=dQw4w9WgXcQ&t=10',
    'https://example.com/?q=a%20b+c&empty=&flag&token=abc&ref=x',
    'https://example.com/?a=1&a=2',
  ])('keeps %s as it is', (url) => {
    expect(cleanUrl(url)).toBe(url)
  })

  it.each(['ftp://example.com/', 'javascript:alert(1)', 'file:///c:/a', 'about:blank', 'nonsense'])(
    'refuses %s',
    (raw) => {
      expect(() => cleanUrl(raw)).toThrow(TypeError)
    },
  )
})

describe('shareUrl', () => {
  it.each([
    ['https://example.com/app#/items/1', 'https://example.com/app'],
    ['https://example.com/a?id=1&token=abc', 'https://example.com/a?id=1'],
    ['https://example.com/a?accessToken=abc&PHPSESSID=1&api_key=2', 'https://example.com/a'],
    ['https://example.com/a?X-Amz-Signature=1&sig=2&code=3&pwd=4', 'https://example.com/a'],
    [
      'https://example.com/a?pw=1&passphrase=2&privatekey=3&userid=4&phone=5',
      'https://example.com/a',
    ],
    ['https://example.com/a?accesskey=1&user_id=2&mobile=3&uid=4', 'https://example.com/a'],
    ['https://example.com/a?auth=1&authorization=1&oauth_state=2', 'https://example.com/a'],
    ['https://example.com/a?x=8f14e45fceea167a5a36dedd4bea2543', 'https://example.com/a'],
    ['https://example.com/a?x=Zk3vR9qLmN2xT7wB5yHc', 'https://example.com/a'],
    ['https://example.com/a?to=bob%40example.com', 'https://example.com/a'],
    ['https://example.com/a?next=https%3A%2F%2Fb.com%2F%3Fx%3D1', 'https://example.com/a'],
    ['https://example.com/a;jsessionid=1A2B;v=2/b', 'https://example.com/a;v=2/b'],
  ])('%s becomes %s', (raw, shared) => {
    expect(shareUrl(raw)).toBe(shared)
  })

  it.each([
    'https://example.com/watch?v=dQw4w9WgXcQ',
    'https://example.com/a?author=smith&keyword=desk&monkeys=1&page=2&flag',
    'https://example.com/a?model=iphone-15-pro-max-256gb-black',
    'https://example.com/a?q=caf%C3%A9+in+lisbon&zero=',
    'https://example.com/a?id=1234567890&date=2026-12-23',
  ])('keeps %s', (url) => {
    expect(shareUrl(url)).toBe(url)
  })
})

it('gives the same result when applied twice', async () => {
  const url = fc
    .tuple(
      fc.webUrl({ withQueryParameters: true, withFragments: true }),
      fc.stringMatching(/^[?#&=a!/;%2-]{0,8}$/),
    )
    .map(([base, extra]) => base + extra)
  await fc.assert(
    fc.property(url, (raw) => {
      fc.pre(URL.canParse(raw))
      expect(cleanUrl(cleanUrl(raw))).toBe(cleanUrl(raw))
      expect(shareUrl(shareUrl(raw))).toBe(shareUrl(raw))
    }),
  )
})
