// @vitest-environment jsdom
import { parseHTML } from 'linkedom'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { cpuTime } from '../../testing/cpu-time.ts'
import { extractPage } from '../extract.ts'
import { extractEventAt, extractProduct, readProduct } from './product.ts'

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
  const read = (page: string, at = url) => readProduct(parse(page), at)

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
    const page = ld({ ...lamp, offers })
    expect(extract(page, `${url}?variant=2`)?.priceMinor).toBe(6000)
    expect(extract(page, `${url}?variant=2&page=3`)?.priceMinor).toBe(6000)
    expect(extract(page)?.priceMinor).toBeNull()
    for (const query of ['?variant=3', '?variant=3&page=1']) {
      expect(extract(page, url + query)).toMatchObject({ priceMinor: null, inStock: null })
    }
  })

  it('reads the address where Firefox hides the iterators of its parameters', () => {
    onTestFinished(() => {
      vi.restoreAllMocks()
    })
    for (const name of ['values', 'keys'] as const) {
      vi.spyOn(URLSearchParams.prototype, name).mockReturnValue(
        {} as URLSearchParamsIterator<string>,
      )
    }
    const page = ld({ ...lamp, offers: { ...offer, url: '/lamp?variant=1' } })
    expect(extract(page, `${url}?variant=1`)?.priceMinor).toBe(4990)
  })

  it('knows a variant by any parameter of the offers, or by SKU', () => {
    const red = { ...offer, url: '/lamp?color=red', availability: 'InStock' }
    expect(extract(ld({ ...lamp, offers: red }), `${url}?color=red`)?.priceMinor).toBe(4990)
    expect(extract(ld({ ...lamp, offers: red }), `${url}?color=blue`)).toMatchObject({
      priceMinor: null,
      inStock: null,
    })
    const offers = [
      { ...offer, sku: 'A' },
      { ...offer, sku: 'B', price: 60 },
    ]
    expect(extract(ld({ ...lamp, offers }), `${url}?item=B`)?.priceMinor).toBe(6000)
  })

  it('reads the variants of a product group', () => {
    const hasVariant = [
      { '@type': 'Product', sku: 'A', url: '/lamp?size=s', offers: offer },
      { '@type': 'Product', sku: 'B', url: '/lamp?size=l', offers: { ...offer, price: 60 } },
    ]
    const page = ld({ '@type': 'ProductGroup', name: 'Arc lamp', hasVariant })
    expect(read(page, `${url}?size=l`)).toEqual({
      source: 'json-ld',
      offerKey: 'shop.example\n1\nsku=B\nurl=/lamp?size=l',
      product: { name: 'Arc lamp', priceMinor: 6000, currency: 'EUR', inStock: null, sku: null },
    })
    expect(extract(page)?.priceMinor).toBeNull()
  })

  it('picks the product in the heading and ignores related ones', () => {
    const other = { ...lamp, name: 'Desk lamp', offers: { ...offer, price: 5 } }
    expect(extract(ld([other, lamp], '<h1>Arc lamp</h1>'))?.priceMinor).toBe(4990)
    expect(extract(ld([other, lamp], '<h1>Lamps</h1>'))).toBeNull()
    expect(extract(ld([other, lamp], '<h1>Lamp</h1>'))).toBeNull()
    const shoe = { ...lamp, name: 'Nike Air Max 90' }
    expect(extract(ld([other, shoe], '<h1>Air Max 90</h1>'))?.name).toBe('Nike Air Max 90')
  })

  it.each([
    [['OutOfStock'], false],
    [['https://schema.org/SoldOut'], false],
    [['OutOfStock', 'InStock'], true],
    [['OutOfStock', 'PreOrder'], null],
    [['PreOrder'], null],
    [['OutOfStock', 'InStoreOnly'], null],
    [[['InStock', 'InStoreOnly']], null],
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

  it('reads product meta tags', () => {
    const tags = `<meta property="og:title" content="Arc lamp | Shop"><meta property="product:price:amount" content="49.90">
      <meta property="product:price:currency" content="EUR"><meta property="product:availability" content="out of stock">`
    expect(read(html('', tags))).toMatchObject({
      source: 'meta',
      product: { name: 'Arc lamp | Shop', priceMinor: 4990, inStock: false },
    })
    const used = '<meta property="product:condition" content="used">'
    expect(extract(html('', tags + used))?.priceMinor).toBeNull()
  })

  it('uses the first source with an offer, and nothing from the others', () => {
    const bare = { '@type': 'Product', name: 'Arc lamp', color: 'red', aggregateRating: {} }
    const tags = `<meta property="og:title" content="Arc lamp"><meta property="product:price:amount" content="49.90">
      <meta property="product:price:currency" content="EUR">`
    const script = (data: object) =>
      `<script type="application/ld+json">${JSON.stringify(data)}</script>`
    expect(read(html('', tags + script(bare)))).toEqual({
      source: 'meta',
      offerKey: 'shop.example\n1',
      product: { name: 'Arc lamp', priceMinor: 4990, currency: 'EUR', inStock: null, sku: null },
    })
    const unclear = { ...bare, offers: { price: 'on request' } }
    expect(read(html('', tags + script(unclear)))).toMatchObject({
      source: 'json-ld',
      product: { priceMinor: null },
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
    ['a member price', { ...offer, validForMemberTier: { name: 'Plus' } }],
    ['a price for ten', { ...offer, eligibleQuantity: { minValue: 10 } }],
    ['a lease', { ...offer, businessFunction: 'http://purl.org/goodrelations/v1#LeaseOut' }],
    ['a price per litre', { ...offer, unitCode: 'LTR' }],
    ['a used one', { ...offer, itemCondition: 'https://schema.org/UsedCondition' }],
    ['one that is like new', { ...offer, itemCondition: 'LikeNew' }],
    ['used ones from several sellers', { itemCondition: 'UsedCondition', offers: [offer, offer] }],
    ['a price that starts later', { ...offer, validFrom: '2999-01-01' }],
    ['a start date it cannot read', { ...offer, validFrom: 'soon' }],
    [
      'a member price further in',
      { ...offer, priceSpecification: { price: 49.9, validForMemberTier: { name: 'Plus' } } },
    ],
    ['a bundle', { ...offer, includesObject: { name: 'Bulb' } }],
    ['another item', { ...offer, itemOffered: { name: 'Bulb' } }],
    ['a down payment', { ...offer, priceComponentType: 'https://schema.org/Downpayment' }],
    [
      'an instalment',
      {
        priceSpecification: {
          price: 49.9,
          priceCurrency: 'EUR',
          priceComponentType: 'https://schema.org/Installment',
        },
      },
    ],
    ['a list price', { ...offer, priceType: 'https://schema.org/ListPrice' }],
    ['an instalment in words', { ...offer, price: '49.90 per month' }],
  ])('JSON-LD: gives no price for %s', (_, offers) => {
    expect(extract(ld({ ...lamp, offers }))).toMatchObject({ name: 'Arc lamp', priceMinor: null })
  })

  it.each([
    ['a price without tax', { priceSpecification: { ...offer, valueAddedTaxIncluded: false } }],
    ['a price that has started', { ...offer, validFrom: '2020-01-01' }],
    ['an old end date', { ...offer, priceValidUntil: '2020-01-01' }],
    [
      'a lower member price beside it',
      { ...offer, priceSpecification: { price: 40, validForMemberTier: { name: 'Plus' } } },
    ],
    ['a used one beside it', [offer, { ...offer, price: 20, itemCondition: 'UsedCondition' }]],
  ])('JSON-LD: gives the price for %s', (_, offers) => {
    expect(extract(ld({ ...lamp, offers }))?.priceMinor).toBe(4990)
  })

  it('gives no price or stock for a product that is itself used', () => {
    const offers = { ...offer, availability: 'InStock', itemCondition: 'NewCondition' }
    const used = { ...lamp, itemCondition: 'https://schema.org/UsedCondition', offers }
    expect(extract(ld(used))).toMatchObject({ priceMinor: null, inStock: null })
  })

  describe('offerKey', () => {
    const keyOf = (offers: object, product: object = {}, at = url) =>
      read(ld({ ...lamp, ...product, offers }), at)?.offerKey
    const specification = { price: 49.9, priceCurrency: 'EUR', valueAddedTaxIncluded: true }

    it.each<[string, unknown, unknown]>([
      ['the SKU', keyOf(offer), keyOf({ ...offer, sku: 'X' })],
      ['the address', keyOf({ ...offer, url: '/x' }), keyOf({ ...offer, url: '/x?variant=2' })],
      ['the name', keyOf(offer), keyOf({ ...offer, name: 'Fabric sample' })],
      ['the region', keyOf(offer), keyOf({ ...offer, eligibleRegion: { name: 'IE' } })],
      ['the host', keyOf(offer), keyOf(offer, {}, 'https://ie.shop.example/lamp')],
      ['the GTIN', keyOf(offer, { gtin13: '1' }), keyOf(offer, { gtin13: '2' })],
      ['the size', keyOf(offer, { size: 'L' }), keyOf(offer, { size: 'S' })],
      [
        'tax',
        keyOf({ priceSpecification: specification }),
        keyOf({ priceSpecification: { ...specification, valueAddedTaxIncluded: false } }),
      ],
      [
        'the item offered',
        keyOf({ ...offer, itemOffered: { name: 'Arc lamp', sku: 'A' } }),
        keyOf({ ...offer, itemOffered: { name: 'Arc lamp', sku: 'B' } }),
      ],
      [
        'a part payment beside the price',
        keyOf(offer),
        keyOf({ ...offer, priceSpecification: { price: 5, priceComponentType: 'Downpayment' } }),
      ],
      [
        'the terms around nested offers',
        keyOf({ offers: [offer] }),
        keyOf({ offers: [offer], areaServed: 'IE' }),
      ],
    ])('changes with %s', (_, before, after) => {
      expect(before).toEqual(expect.any(String))
      expect(after).not.toBe(before)
    })

    it('tells variants apart by any field', () => {
      const group = (variant: object) =>
        read(ld({ '@type': 'ProductGroup', name: 'Arc lamp', hasVariant: [variant] }))?.offerKey
      const variant = { '@type': 'Product', name: 'Arc lamp', offers: offer }
      const keys = [{}, { gtin13: '1' }, { gtin13: '2' }, { size: 'S' }, { name: 'Small' }]
      expect(new Set(keys.map((own) => group({ ...variant, ...own }))).size).toBe(5)
    })

    it('stays the same while price, stock, dates and ratings move', () => {
      const at = (day: string, price: number, left: number) => ({
        ...offer,
        '@id': `#${day}`,
        price,
        sku: 'X',
        validFrom: `2020-01-${day}`,
        priceValidUntil: `2027-01-${day}`,
        availability: left ? 'InStock' : 'OutOfStock',
        availabilityEnds: `2027-02-${day}`,
        inventoryLevel: { '@type': 'QuantitativeValue', value: left },
        offerCount: left,
        shippingDetails: { deliveryTime: { cutoffTime: `${day}:00` } },
        seller: { name: 'Shop', aggregateRating: { ratingValue: left } },
        priceSpecification: [
          { price, priceCurrency: 'EUR', validThrough: `2027-01-${day}` },
          ...(left ? [{ price: 90, priceCurrency: 'EUR', priceType: 'ListPrice', name: day }] : []),
        ],
      })
      const product = (day: string) => ({
        dateModified: day,
        description: `Lamp, ${day}`,
        image: `/${day}.png`,
        review: [day],
      })
      const before = keyOf(at('10', 90, 0), product('10'))
      expect(before).toBe('shop.example\n1\nseller.name=Shop\nsku=X\nsku=L1')
      expect(keyOf(at('11', 60, 7), product('11'))).toBe(before)
    })
  })

  it.each([
    ['a lease', { businessFunction: 'http://purl.org/goodrelations/v1#LeaseOut' }],
    ['members', { validForMemberTier: { name: 'Plus' } }],
  ])('refuses nested offers when the offer around them is for %s', (_, terms) => {
    const offers = { '@type': 'AggregateOffer', ...terms, offers: [offer, offer] }
    expect(extract(ld({ ...lamp, offers }))?.priceMinor).toBeNull()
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
  })

  it('stays fast on hostile pages', () => {
    const many = (count: number, item: string) => item.repeat(count)
    const pages = [
      ld({ ...lamp, name: '1'.repeat(100_000), sku: 'x'.repeat(100_000) }),
      ld({ ...lamp, offers: Array(20_000).fill(offer) }),
      ld({ ...lamp, offers: { ...offer, price: Array(50_000).fill('£1') } }),
      ld(Array(50_000).fill(lamp)),
      ld({
        ...lamp,
        offers: {
          ...Object.fromEntries(Array.from({ length: 30_000 }, (_, index) => [`f${index}`, 'x'])),
          offers: Array(300).fill(offer),
        },
      }),
      html(
        '',
        `<script type="application/ld+json">{"@type":"Product","name":"A","offers":${'{"a":'.repeat(5000)}1${'}'.repeat(5000)}}</script>`,
      ),
      html(
        `<div itemscope itemtype="https://schema.org/Product">${many(20_000, '<i itemprop="price">1</i>')}</div>`,
      ),
      html(`${many(3000, '<div>')}<h1>A</h1><b itemscope itemprop="offers">£1</b>`),
      ld({
        ...lamp,
        itemCondition: Array(50_000).fill('New'),
        offers: Array(20_000).fill(offer),
      }),
      ld({ ...lamp, offers: Array(300).fill({ ...offer, url: `/lamp?${many(200, 'a&')}` }) }),
    ]
    for (const page of pages) {
      const doc = parse(page)
      const time = cpuTime(() => {
        extractProduct(doc, `${url}?${many(1000, 'a&')}`)
        extractEventAt(doc)
      })
      expect(time).toBeLessThan(1000)
    }
  })

  it('does not read a price from visible text', () => {
    const page = html('<h1>Arc lamp</h1><p class="price">£49.90</p><button>Add to basket</button>')
    expect(extract(page)).toBeNull()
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
