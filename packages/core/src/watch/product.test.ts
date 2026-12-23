// @vitest-environment jsdom
import { parseHTML } from 'linkedom'
import { describe, expect, it } from 'vitest'
import { extractPage } from '../extract.ts'
import { extractEventAt, extractProduct } from './product.ts'

const url = 'https://shop.example/lamp'
const parsers = [
  { name: 'linkedom', parse: (html: string): Document => parseHTML(html).document },
  {
    name: 'browser DOM',
    parse: (html: string): Document => new DOMParser().parseFromString(html, 'text/html'),
  },
]

const offer = { '@type': 'Offer', price: '49.90', priceCurrency: 'EUR' }
const lamp = { '@type': 'Product', name: 'Arc lamp', sku: 'L1', offers: offer }

function html(body: string, head = '', lang = 'en'): string {
  return `<!doctype html><html lang="${lang}"><head>${head}</head><body>${body}</body></html>`
}

function ld(data: unknown, body = ''): string {
  return html(body, `<script type="application/ld+json">${JSON.stringify(data)}</script>`)
}

describe.each(parsers)('extractProduct with $name', ({ parse }) => {
  const extract = (page: string, at = url) => extractProduct(parse(page), at)

  it('reads JSON-LD', () => {
    const offers = { ...offer, availability: 'https://schema.org/InStock' }
    expect(extract(ld({ ...lamp, offers }))).toEqual({
      name: 'Arc lamp',
      priceMinor: 4990,
      currency: 'EUR',
      inStock: true,
      sku: 'L1',
    })
  })

  it.each([
    ['a list', [{ '@type': 'WebSite' }, lamp]],
    ['@graph', { '@graph': [{ '@type': 'WebPage' }, lamp] }],
    ['mainEntity', { '@type': 'WebPage', mainEntity: lamp }],
    ['several types', { ...lamp, '@type': ['VideoGame', 'Product'] }],
    ['the same product twice', [lamp, lamp]],
    [
      'AggregateOffer with one price',
      { ...lamp, offers: { lowPrice: 49.9, highPrice: 49.9, priceCurrency: 'EUR' } },
    ],
    [
      'AggregateOffer with equal offers',
      { ...lamp, offers: { lowPrice: 1, offers: [offer, offer] } },
    ],
    [
      'a list price beside the price',
      {
        ...lamp,
        offers: {
          priceSpecification: [
            { price: 49.9, priceCurrency: 'EUR' },
            { price: 80, priceCurrency: 'EUR', priceType: 'https://schema.org/ListPrice' },
          ],
        },
      },
    ],
    [
      'an offer whose list price is the same',
      {
        ...lamp,
        offers: {
          ...offer,
          priceSpecification: { price: 49.9, priceType: 'https://schema.org/ListPrice' },
        },
      },
    ],
  ])('finds the price in %s', (_, data) => {
    expect(extract(ld(data))).toMatchObject({ name: 'Arc lamp', priceMinor: 4990, currency: 'EUR' })
  })

  it.each([
    ['a price range', { lowPrice: 10, highPrice: 20, priceCurrency: 'EUR' }],
    ['a price that is only a lower bound', { lowPrice: 10, priceCurrency: 'EUR' }],
    ['variants with different prices', [offer, { ...offer, price: 60 }]],
    ['a price of zero', { ...offer, price: '0.00' }],
    ['a currency that does not exist', { ...offer, priceCurrency: 'XQQ' }],
  ])('gives no price for %s, even if a meta tag has one', (_, offers) => {
    const head = `<meta property="og:title" content="Arc lamp"><meta property="og:price:amount" content="10"><meta property="og:price:currency" content="EUR"><script type="application/ld+json">${JSON.stringify({ ...lamp, offers })}</script>`
    expect(extract(html('', head))).toMatchObject({ name: 'Arc lamp', priceMinor: null })
  })

  it('takes the variant that the address names', () => {
    const offers = [
      { ...offer, url: '/lamp?variant=1' },
      { ...offer, price: 60, url: '/lamp?variant=2' },
    ]
    expect(extract(ld({ ...lamp, offers }), `${url}?variant=2`)?.priceMinor).toBe(6000)
    expect(extract(ld({ ...lamp, offers }))?.priceMinor).toBeNull()
  })

  it('picks the product in the heading and ignores related ones', () => {
    const other = { ...lamp, name: 'Desk lamp', offers: { ...offer, price: 5 } }
    expect(extract(ld([other, lamp], '<h1>Arc lamp</h1>'))?.priceMinor).toBe(4990)
    expect(extract(ld([other, lamp], '<h1>Lamps</h1>'))).toBeNull()
  })

  it.each([
    [['OutOfStock'], false],
    [['https://schema.org/SoldOut'], false],
    [['OutOfStock', 'InStock'], true],
    [['OutOfStock', 'PreOrder'], null],
    [['PreOrder'], null],
  ])('reads availability %j as %s', (statuses, inStock) => {
    const offers = statuses.map((availability) => ({ ...offer, availability }))
    expect(extract(ld({ ...lamp, offers }))?.inStock).toBe(inStock)
  })

  it('survives broken and hostile JSON-LD', () => {
    const blocks = ['{', 'null', '[[1]]', '{"@type":"Product","name":{},"offers":7}']
    const head = blocks.map((block) => `<script type="application/ld+json">${block}</script>`)
    expect(extract(html('', head.join('')))).toBeNull()
  })

  it('reads microdata without mixing in nested related products', () => {
    const body = `<div itemscope itemtype="https://schema.org/Product">
      <h1 itemprop="name">Arc lamp</h1><meta itemprop="sku" content="L1">
      <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
        <meta itemprop="priceCurrency" content="GBP"><span itemprop="price">£1,049.90</span>
        <link itemprop="availability" href="https://schema.org/OutOfStock"></div>
      <div itemprop="isRelatedTo" itemscope itemtype="https://schema.org/Product">
        <span itemprop="name">Bulb</span><span itemprop="price" content="3"></span></div></div>`
    expect(extract(html(body))).toEqual({
      name: 'Arc lamp',
      priceMinor: 104990,
      currency: 'GBP',
      inStock: false,
      sku: 'L1',
    })
  })

  it('reads product meta tags, and fills a gap in JSON-LD from them', () => {
    const tags = `<meta property="og:title" content="Arc lamp | Shop"><meta property="product:price:amount" content="49.90">
      <meta property="product:price:currency" content="EUR"><meta property="product:availability" content="out of stock">`
    expect(extract(html('', tags))).toMatchObject({ priceMinor: 4990, inStock: false })
    const bare = `<script type="application/ld+json">{"@type":"Product","name":"Arc lamp","sku":"L1"}</script>`
    expect(extract(html('', tags + bare))).toMatchObject({
      name: 'Arc lamp',
      sku: 'L1',
      priceMinor: 4990,
    })
  })

  it.each([
    ['a monthly price', { ...offer, priceSpecification: { price: 49.9, billingDuration: 'P1M' } }],
    [
      'a price per kilo',
      {
        priceSpecification: { price: 49.9, priceCurrency: 'EUR', referenceQuantity: { value: 1 } },
      },
    ],
    [
      'a delivery charge',
      {
        priceSpecification: {
          '@type': 'DeliveryChargeSpecification',
          price: 49.9,
          priceCurrency: 'EUR',
        },
      },
    ],
    [
      'a price without tax',
      { priceSpecification: { price: 49.9, priceCurrency: 'EUR', valueAddedTaxIncluded: false } },
    ],
    ['a member price', { ...offer, validForMemberTier: { name: 'Plus' } }],
    ['a price for ten', { ...offer, eligibleQuantity: { minValue: 10 } }],
    ['a lease', { ...offer, businessFunction: 'http://purl.org/goodrelations/v1#LeaseOut' }],
    ['a price per litre', { ...offer, unitCode: 'LTR' }],
    ['a price described as rent', { ...offer, description: 'Rental, three days' }],
    ['a used one', { ...offer, itemCondition: 'https://schema.org/UsedCondition' }],
    ['a bundle', { ...offer, includesObject: { name: 'Bulb' } }],
    ['another item', { ...offer, itemOffered: { name: 'Bulb' } }],
    ['a deposit', { ...offer, name: 'Deposit' }],
    ['a trade-in', { ...offer, name: 'Price with trade-in' }],
    ['a list price', { ...offer, priceType: 'https://schema.org/ListPrice' }],
    ['an instalment in words', { ...offer, price: '49.90 per month' }],
  ])('JSON-LD: gives no price for %s', (_, offers) => {
    expect(extract(ld({ ...lamp, offers }))).toMatchObject({ name: 'Arc lamp', priceMinor: null })
  })

  it.each([
    '<b itemprop="price" content="9.90">£9.90</b> per month',
    '<b itemprop="price">£9.90</b> deposit',
    'From <b itemprop="price" content="9.90">£9.90</b>',
  ])('microdata: gives no price for %s', (price) => {
    const body = `<div itemscope itemtype="https://schema.org/Product"><h1 itemprop="name">Arc lamp</h1>
      <div itemprop="offers" itemscope itemtype="https://schema.org/Offer"><meta itemprop="priceCurrency" content="GBP"><p>${price}</p></div></div>`
    expect(extract(html(body))).toMatchObject({ name: 'Arc lamp', priceMinor: null })
  })

  it('meta tags: gives no price when variants differ', () => {
    const tag = (price: string) => `<meta property="og:price:amount" content="${price}">`
    const head = `<meta property="og:title" content="Arc lamp"><meta property="og:price:currency" content="EUR">`
    expect(extract(html('', head + tag('10') + tag('20')))?.priceMinor).toBeNull()
    expect(extract(html('', head + tag('10') + tag('10')))?.priceMinor).toBe(1000)
  })

  it('never puts the price of one product under the name of another', () => {
    const bare = { ...lamp, offers: undefined }
    const bulb = `<div itemscope itemtype="https://schema.org/Product"><b itemprop="name">Bulb</b>
      <div itemprop="offers" itemscope><meta itemprop="price" content="30"><meta itemprop="priceCurrency" content="EUR"></div></div>`
    for (const heading of ['', '<h1>Arc lamp</h1>']) {
      expect(extract(ld(bare, heading + bulb))).toMatchObject({
        name: 'Arc lamp',
        priceMinor: null,
      })
    }
    expect(extract(html(`<h1>Arc lamp</h1>${bulb}`))).toBeNull()
    expect(extract(ld({ ...lamp, name: 'Arc lamp bulb' }, '<h1>Arc lamp</h1>'))).toBeNull()
  })

  it('stays fast on hostile pages', () => {
    const many = (count: number, item: string) => item.repeat(count)
    const pages = [
      ld({ ...lamp, name: '1'.repeat(100_000), sku: 'x'.repeat(100_000) }),
      ld({ ...lamp, offers: Array(20_000).fill(offer) }),
      ld({ ...lamp, offers: { ...offer, price: Array(50_000).fill('£1') } }),
      ld(Array(50_000).fill(lamp)),
      html(
        `<div itemscope itemtype="https://schema.org/Product">${many(20_000, '<i itemprop="price">1</i>')}</div>`,
      ),
      html(
        `<h1>A</h1>${many(3000, '<div class="price">')}£1${many(3000, '</div>')}<button>Buy now</button>`,
      ),
      html(`${many(3000, '<div>')}<h1>A</h1><p class="price">£1</p><button>Buy now</button>`),
    ]
    for (const page of pages) {
      const doc = parse(page)
      const start = performance.now()
      extractProduct(doc, url)
      extractEventAt(doc)
      expect(performance.now() - start).toBeLessThan(1000)
    }
  })

  describe('without markup', () => {
    const buy = '<button> Add to basket </button>'
    const product = (price: string, rest = buy) =>
      html(`<main><div><h1>Arc lamp</h1>${price}${rest}</div>
        <section><p class="price">£5.00</p></section></main>`)

    it('reads the one price beside the heading', () => {
      expect(extract(product('<p class="price font-bold">£49.90</p>'))).toEqual({
        name: 'Arc lamp',
        priceMinor: 4990,
        currency: 'GBP',
        inStock: null,
        sku: null,
      })
      const sale = '<p class="price"><del>£80.00</del> <ins>£49.90</ins></p>'
      expect(extract(product(sale))?.priceMinor).toBe(4990)
    })

    it.each([
      ['no currency', product('<p class="price">49.90</p>')],
      ['two prices', product('<p class="price">£49.90</p><p class="price">£59.90</p>')],
      ['a "from" price', product('<p class="price">From £49.90</p>')],
      [
        'an instalment beside it',
        product('<p class="price">£49.90</p><p>or 3 payments of £16.63</p>'),
      ],
      ['a unit after the price', product('<span class="price">£16.63</span> per month')],
      [
        'a unit on the next line',
        product('<p class="price">£16.63</p><p>per month for 3 months</p>'),
      ],
      ['"from" on the line before', product('<p>From</p><p class="price">£16.63</p>')],
      ['a deposit', product('<p>Deposit</p><p class="price">£16.63</p>')],
      ['cents in their own element', product('<p class="price">£49<span>90</span></p>')],
      ['raised cents', product('<p class="price">£49<sup>90</sup></p>')],
      ['nothing to buy', product('<p class="price">£49.90</p>', '')],
      ['a dollar sign from an unknown country', product('<p class="price">$49.90</p>')],
      ['a second heading', product('<h1>Also</h1><p class="price">£49.90</p>')],
    ])('gives up on %s', (_, page) => {
      expect(extract(page)).toBeNull()
    })

    it('uses the language region to read a dollar sign', () => {
      const page = html(`<h1>Arc lamp</h1><p class="price">$49.90</p>${buy}`, '', 'en-CA')
      expect(extract(page)?.currency).toBe('CAD')
    })
  })

  it('finds nothing on an article', () => {
    expect(extract(html('<h1>Lamps, a history</h1><p>They cost £50 in 1890.</p>'))).toBeNull()
  })
})

describe.each(parsers)('extractEventAt with $name', ({ parse }) => {
  const event = { '@type': 'MusicEvent', name: 'Concert', startDate: '2027-03-01T20:00:00+01:00' }
  const extract = (data: unknown, body = '') => extractEventAt(parse(ld(data, body)))

  it('reads the start', () => {
    expect(extract(event)).toBe(Date.UTC(2027, 2, 1, 19))
    expect(extract({ ...event, startDate: '2027-03-01' })).toBe(new Date(2027, 2, 1).getTime())
  })

  it.each([
    ['a cancelled event', { ...event, eventStatus: 'https://schema.org/EventCancelled' }],
    ['a date it cannot read', { ...event, startDate: 'soon' }],
    ['a list of different events', [event, { ...event, name: 'Play', startDate: '2027-04-01' }]],
    ['one event on several dates', [event, { ...event, startDate: '2027-04-01' }]],
    ['no event', { '@type': 'Article' }],
  ])('returns null for %s', (_, data) => {
    expect(extract(data)).toBeNull()
  })
})

it('is part of page extraction', () => {
  const page = extractPage(
    parseHTML(ld([lamp, { '@type': 'Event', name: 'Arc lamp', startDate: '2027-03-01T00:00Z' }]))
      .document,
    url,
  )
  expect(page).toMatchObject({ product: { priceMinor: 4990 }, eventAt: Date.UTC(2027, 2, 1) })
})
