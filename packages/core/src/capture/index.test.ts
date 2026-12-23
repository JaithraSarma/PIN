import { describe, expect, it } from 'vitest'
import { isCandidate, type Signals, scoreCapture, scoreFeatures } from './index.ts'

/** An article that was opened and barely looked at. */
function page(changes: Partial<Signals> = {}): Signals {
  return {
    url: 'https://example.com/essays/ports',
    activeSeconds: 20,
    scrollDepth: 0.2,
    visits7d: 1,
    wordCount: 1000,
    selections: 0,
    copies: 0,
    addedToCart: false,
    setPriceAlert: false,
    priceMinor: null,
    currency: null,
    ogType: 'article',
    schemaTypes: [],
    hasPasswordField: false,
    hasVideo: false,
    linkDensity: 0.1,
    ...changes,
  }
}

const loved: Partial<Signals> = {
  activeSeconds: 400,
  scrollDepth: 0.95,
  visits7d: 3,
  selections: 3,
  copies: 1,
}

describe('isCandidate', () => {
  it('rejects a page that was only glanced at', () => {
    expect(isCandidate(page())).toBe(false)
  })

  it.each<[string, Partial<Signals>]>([
    ['long dwell with deep scroll', { activeSeconds: 91, scrollDepth: 0.61 }],
    ['a third visit in a week', { visits7d: 3 }],
    ['selected text', { selections: 1 }],
    ['copied text', { copies: 1 }],
    ['a cart', { addedToCart: true }],
    ['a price alert', { setPriceAlert: true }],
    ['a product at a notable price', { ogType: 'product', priceMinor: 5_000 }],
    ['a product priced in yen', { ogType: 'product', priceMinor: 9_000, currency: 'JPY' }],
    ['an event', { schemaTypes: ['MusicEvent'] }],
    ['a job posting', { schemaTypes: ['JobPosting'] }],
    ['a long text', { wordCount: 1501 }],
    [
      'a video watched without scrolling',
      { activeSeconds: 91, scrollDepth: 0, hasVideo: true, schemaTypes: ['VideoObject'] },
    ],
  ])('accepts %s', (_, changes) => {
    expect(isCandidate(page(changes))).toBe(true)
  })

  it.each<[string, Partial<Signals>]>([
    ['long dwell without scroll', { activeSeconds: 300, scrollDepth: 0.6 }],
    ['deep scroll without dwell', { activeSeconds: 90, scrollDepth: 1 }],
    ['a cheap product', { ogType: 'product', priceMinor: 4_999 }],
    ['a cheap product in yen', { ogType: 'product', priceMinor: 5_000, currency: 'JPY' }],
    ['a price in an unlisted currency', { ogType: 'product', priceMinor: 9e6, currency: 'XYZ' }],
    ['a price on a page that is not a product', { priceMinor: 90_000 }],
  ])('rejects %s', (_, changes) => {
    expect(isCandidate(page(changes))).toBe(false)
  })
})

describe('vetoes', () => {
  it.each([
    'https://example.com',
    'https://example.com/?utm_source=x',
    'https://example.com/index.html',
    'https://example.com/en-gb/',
    'https://example.com/gb/en/',
    'https://example.com/en/index.html',
    'https://example.com/search?q=desk',
    'https://example.com/search/desk',
    'https://example.com/en/search/desk',
    'https://example.com/maps/search/cafe',
    'https://example.com/results?search_query=desk',
    'https://example.com/s?k=desk',
    'https://example.com/to-rent/find.html?beds=2',
    'https://example.com/docs/lookup?q=desk',
    'https://example.com/home',
    'https://example.com/en/home',
    'https://example.com/en/news/',
    'https://example.com/feed/subscriptions',
    'https://example.com/newest',
    'https://example.com/r/woodworking/',
    'https://example.com/r/woodworking/top',
    'https://example.com/document/d/1a2b/edit',
  ])('never saves %s', (url) => {
    const signals = page({ ...loved, url })
    expect(isCandidate(signals)).toBe(false)
    expect(scoreCapture(signals).pin).toBe(false)
  })

  it('never saves a page with a password field', () => {
    expect(scoreCapture(page({ ...loved, hasPasswordField: true })).pin).toBe(false)
  })

  it('never saves a private page', () => {
    const url = 'https://mail.google.com/mail/u/0/#inbox/abc'
    expect(scoreCapture(page({ ...loved, url })).pin).toBe(false)
  })

  it.each([
    'https://example.com/essays/ports',
    'https://example.com/guide/search',
    'https://example.com/en/guide/search',
    'https://example.com/news/2026/harbour',
    'https://example.com/en/news/2026/harbour',
    'https://example.com/r/woodworking/comments/1a2b/dovetails',
  ])('allows %s', (url) => {
    expect(scoreCapture(page({ ...loved, url })).pin).toBe(true)
  })
})

describe('scoreCapture', () => {
  it('returns values from 0 to 1 for every feature, whatever the input', () => {
    const extreme = page({
      activeSeconds: 1e6,
      scrollDepth: 1.2,
      visits7d: 500,
      wordCount: 0,
      selections: 99,
      copies: 99,
      addedToCart: true,
      priceMinor: 1e9,
      ogType: 'product',
      linkDensity: 1.5,
    })
    for (const signals of [page(), extreme]) {
      const { features, score } = scoreCapture(signals)
      for (const value of features) {
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThanOrEqual(1)
      }
      expect(scoreFeatures(features)).toBe(score)
    }
  })

  it('treats numbers that are not finite as 0', () => {
    const { score, pin } = scoreCapture(
      page({
        activeSeconds: Number.NaN,
        scrollDepth: Number.NaN,
        visits7d: Number.POSITIVE_INFINITY,
        wordCount: Number.NaN,
        priceMinor: Number.NaN,
        linkDensity: Number.NaN,
        ogType: 'product',
      }),
    )
    expect(score).toBeGreaterThan(0)
    expect(score).toBeLessThan(0.5)
    expect(pin).toBe(false)
  })

  it.each<[string, Partial<Signals>, Partial<Signals>]>([
    ['reading longer', { activeSeconds: 60 }, { activeSeconds: 240 }],
    ['scrolling further', { scrollDepth: 0.2 }, { scrollDepth: 0.9 }],
    ['coming back', { visits7d: 1 }, { visits7d: 3 }],
    ['selecting text', { selections: 0 }, { selections: 1 }],
    ['copying', { copies: 0 }, { copies: 1 }],
    ['a price alert', { setPriceAlert: false }, { setPriceAlert: true }],
    ['a page that is not a daily habit', { visits7d: 9 }, { visits7d: 4 }],
    ['text over links', { linkDensity: 0.8 }, { linkDensity: 0.1 }],
    [
      'prose over legal text',
      { url: 'https://example.com/legal/terms-of-service' },
      { url: 'https://example.com/essays/ports' },
    ],
  ])('prefers %s', (_, worse, better) => {
    expect(scoreCapture(page(better)).score).toBeGreaterThan(scoreCapture(page(worse)).score)
  })

  it('counts a cart only as far as the price', () => {
    const cart = { ogType: 'product', addedToCart: true, activeSeconds: 120, scrollDepth: 0.7 }
    expect(scoreCapture(page({ ...cart, priceMinor: 1_200 })).pin).toBe(false)
    expect(scoreCapture(page({ ...cart, priceMinor: 20_000 })).pin).toBe(true)
  })

  it.each<[string, Partial<Signals>]>([
    ['a job ad', { schemaTypes: ['JobPosting'] }],
    ['an event', { schemaTypes: ['MusicEvent'] }],
    ['an expensive product', { ogType: 'product', priceMinor: 100_000, currency: 'USD' }],
  ])('saves %s after a proper look, a return or a copy, never after a skim', (_, type) => {
    const pin = (changes: Partial<Signals>) => scoreCapture(page({ ...type, ...changes })).pin
    expect(pin({ activeSeconds: 15, scrollDepth: 0 })).toBe(false)
    expect(pin({ activeSeconds: 40, scrollDepth: 0.4 })).toBe(false)
    expect(pin({ activeSeconds: 120, scrollDepth: 0.7 })).toBe(true)
    expect(pin({ visits7d: 3 })).toBe(true)
    expect(pin({ copies: 1 })).toBe(true)
  })

  it('explains itself with the strongest reasons first, at most three', () => {
    const { reasons } = scoreCapture(page({ activeSeconds: 240, scrollDepth: 0.9, visits7d: 3 }))
    expect(reasons).toEqual([
      'Scrolled through 90% of it',
      'Opened 3 times this week',
      'Read for 4 min',
    ])
  })

  it('says watched, not read, for a video', () => {
    const { reasons } = scoreCapture(
      page({ activeSeconds: 1200, hasVideo: true, ogType: 'video.other', schemaTypes: [] }),
    )
    expect(reasons).toContain('Watched for 20 min')
    expect(reasons.join()).not.toContain('Read for')
  })
})
