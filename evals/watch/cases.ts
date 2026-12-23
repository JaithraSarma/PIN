export interface WatchCase {
  id: string
  kind: 'price' | 'availability'
  before: string
  after: string
  expected: 'ping' | 'quiet' | 'cannot be watched'
  /** What the watched address ends in. */
  query?: string
}

type Json = Record<string, unknown>

function script(data: Json, body = ''): string {
  return `<script type="application/ld+json">${JSON.stringify(data)}</script>${body}`
}

interface Offer {
  name?: string
  sku?: string | null
  price?: string | number
  currency?: string
  stock?: string
  /** More fields of the offer. */
  extra?: Json
  /** More fields of the product. */
  product?: Json
  body?: string
}

/** Schema.org JSON-LD, the way most shops publish it. */
function jsonLd({
  name = 'Trail shoe',
  sku = 'TS-9',
  price,
  currency = 'EUR',
  stock = 'InStock',
  extra,
  product,
  body = '',
}: Offer) {
  const offers = {
    '@type': 'Offer',
    price,
    priceCurrency: currency,
    availability: `https://schema.org/${stock}`,
    ...extra,
  }
  const data = { '@type': 'Product', name, sku: sku ?? undefined, offers, ...product }
  return script(data, `<title>${name}</title><h1>${name}</h1>${body}`)
}

/** Microdata with a visible local price, as older European shops have it. */
function microdata(price: string, stock = 'InStock', old = '') {
  return `<div itemscope itemtype="http://schema.org/Product"><h1 itemprop="name">Kettle 1.7 l</h1>
    <div itemprop="offers" itemscope itemtype="http://schema.org/Offer"><meta itemprop="priceCurrency" content="EUR">
    ${old}<span itemprop="price">${price}</span><link itemprop="availability" href="http://schema.org/${stock}"></div></div>`
}

/** Hosted shop themes that only fill in the social tags. */
function metaTags(price: string, currency = 'GBP', name = 'Board game', body = '') {
  return `<meta property="og:type" content="product"><meta property="og:title" content="${name}">
    <meta property="product:price:amount" content="${price}"><meta property="product:price:currency" content="${currency}">
    <h1>${name}</h1>${body}`
}

function group(...prices: number[]) {
  const offers = prices.map((price) => ({ '@type': 'Offer', price, priceCurrency: 'USD' }))
  const data = { '@graph': [{ '@type': 'Product', name: 'Desk', sku: 'D1', offers }] }
  return script(data, '<h1>Desk</h1>')
}

/** JSON-LD for the lamp, with a related bulb in microdata that keeps its price. */
function lampPage(withOffer: boolean) {
  const offers = withOffer ? { price: 120, priceCurrency: 'EUR' } : undefined
  const data = { '@type': 'Product', name: 'Arc lamp', sku: 'A1', offers }
  return `${script(data)}<h1>Arc lamp</h1>
    <div itemscope itemtype="http://schema.org/Product"><b itemprop="name">Bulb</b><div itemprop="offers" itemscope>
    <meta itemprop="price" content="30"><meta itemprop="priceCurrency" content="EUR"></div></div>`
}

/** Shopify's way: one offer for each variant, with its own address. */
function variants(...offers: { id: number; price: number; stock?: string }[]) {
  return jsonLd({
    product: {
      offers: offers.map(({ id, price, stock = 'InStock' }) => ({
        '@type': 'Offer',
        url: `/item?variant=${id}`,
        price,
        priceCurrency: 'EUR',
        availability: `https://schema.org/${stock}`,
      })),
    },
  })
}

/** The price is gone, and the visible text now holds the price of something else. */
function onRequest(label: string): WatchCase {
  return {
    id: `price-on-request-${label.toLowerCase().replace(' ', '-')}`,
    kind: 'price',
    before: jsonLd({ price: 12, currency: 'GBP' }),
    after: `<h1>Trail shoe</h1><p class="price">Price on request</p><p>${label}</p>
      <p class="price">£9.99</p><button>Add to basket</button>`,
    expected: 'quiet',
  }
}

const was = '<del>120.00</del>'
const soldOut = { price: 90, stock: 'OutOfStock' }
const blocked = '<title>Just a moment</title><h1>Checking your browser</h1>'

export const cases: WatchCase[] = [
  {
    id: 'plain-drop',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ price: 72 }),
    expected: 'ping',
  },
  {
    id: 'small-drop',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ price: 117 }),
    expected: 'quiet',
  },
  {
    id: 'price-rise',
    kind: 'price',
    before: jsonLd({ price: 72 }),
    after: jsonLd({ price: 120 }),
    expected: 'quiet',
  },
  {
    id: 'format-only',
    kind: 'price',
    before: jsonLd({ price: '1299.00' }),
    after: jsonLd({ price: '1.299,00' }),
    expected: 'quiet',
  },
  {
    id: 'cents-read-as-units',
    kind: 'price',
    before: jsonLd({ price: 12900 }),
    after: jsonLd({ price: '129.00' }),
    expected: 'quiet',
  },
  {
    id: 'currency-switch',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ price: 100, currency: 'GBP' }),
    expected: 'quiet',
  },
  {
    id: 'replaced-product',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ name: 'Trail sock', sku: 'SK-1', price: 12.5 }),
    expected: 'quiet',
  },
  {
    id: 'yen-drop',
    kind: 'price',
    before: jsonLd({ price: '12800', currency: 'JPY' }),
    after: jsonLd({ price: '9800', currency: 'JPY' }),
    expected: 'ping',
  },
  {
    id: 'cheap-and-sold-out',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ price: 60, stock: 'OutOfStock' }),
    expected: 'quiet',
  },
  {
    id: 'microdata-drop',
    kind: 'price',
    before: microdata('1.049,00 €'),
    after: microdata('899,00 €'),
    expected: 'ping',
  },
  {
    id: 'becomes-from-price',
    kind: 'price',
    before: microdata('49,00 €'),
    after: microdata('ab 29,00 €'),
    expected: 'quiet',
  },
  {
    id: 'meta-drop',
    kind: 'price',
    before: metaTags('34.99'),
    after: metaTags('24.99'),
    expected: 'ping',
  },
  {
    id: 'cheaper-variant-added',
    kind: 'price',
    before: group(400),
    after: group(400, 250),
    expected: 'quiet',
  },
  {
    id: 'bot-check',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: blocked,
    expected: 'quiet',
  },
  {
    id: 'restocked',
    kind: 'availability',
    before: jsonLd(soldOut),
    after: jsonLd({ price: 90 }),
    expected: 'ping',
  },
  {
    id: 'pre-order-only',
    kind: 'availability',
    before: jsonLd(soldOut),
    after: jsonLd({ price: 90, stock: 'PreOrder' }),
    expected: 'quiet',
  },
  {
    id: 'microdata-restocked',
    kind: 'availability',
    before: microdata('49,00 €', 'OutOfStock'),
    after: microdata('49,00 €'),
    expected: 'ping',
  },
  {
    id: 'other-product-left',
    kind: 'price',
    before: lampPage(true),
    after: lampPage(false),
    expected: 'quiet',
  },
  {
    id: 'lease-price',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({
      price: 40,
      extra: { businessFunction: 'http://purl.org/goodrelations/v1#LeaseOut' },
    }),
    expected: 'quiet',
  },
  {
    id: 'used-one-left',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ price: 40, extra: { itemCondition: 'https://schema.org/UsedCondition' } }),
    expected: 'quiet',
  },
  {
    id: 'visible-price-only',
    kind: 'price',
    before: '<h1>Wool blanket</h1><p class="price">£80.00</p><button>Add to basket</button>',
    after: '<h1>Wool blanket</h1><p class="price">£55.00</p><button>Add to basket</button>',
    expected: 'cannot be watched',
  },
  {
    id: 'price-range',
    kind: 'price',
    before: jsonLd({ product: { offers: { lowPrice: 60, highPrice: 90, priceCurrency: 'EUR' } } }),
    after: jsonLd({ price: 50 }),
    expected: 'cannot be watched',
  },
  {
    id: 'sale-beside-old-price',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ price: 72, body: was }),
    expected: 'ping',
  },
  {
    id: 'sale-with-list-price',
    kind: 'price',
    before: jsonLd({
      extra: {
        priceSpecification: { price: 120, priceCurrency: 'EUR', valueAddedTaxIncluded: false },
      },
    }),
    after: jsonLd({
      extra: {
        priceSpecification: [
          { price: 72, priceCurrency: 'EUR', valueAddedTaxIncluded: false },
          { price: 120, priceCurrency: 'EUR', priceType: 'https://schema.org/ListPrice' },
        ],
      },
    }),
    expected: 'ping',
  },
  {
    id: 'microdata-sale-beside-old-price',
    kind: 'price',
    before: microdata('120,00 €'),
    after: microdata('72,00 €', 'InStock', was),
    expected: 'ping',
  },
  {
    id: 'meta-sale-beside-old-price',
    kind: 'price',
    before: metaTags('120.00'),
    after: metaTags('72.00', 'GBP', 'Board game', was),
    expected: 'ping',
  },
  {
    id: 'variant-drop',
    kind: 'price',
    query: '?variant=2',
    before: variants({ id: 1, price: 40 }, { id: 2, price: 60 }),
    after: variants({ id: 1, price: 40 }, { id: 2, price: 45 }),
    expected: 'ping',
  },
  {
    id: 'variant-gone-cheaper-one-left',
    kind: 'price',
    query: '?variant=2',
    before: variants({ id: 1, price: 40 }, { id: 2, price: 60 }),
    after: variants({ id: 1, price: 40 }),
    expected: 'quiet',
  },
  {
    id: 'variant-gone-other-in-stock',
    kind: 'availability',
    query: '?variant=2',
    before: variants({ id: 1, price: 40 }, { id: 2, price: 40, stock: 'OutOfStock' }),
    after: variants({ id: 1, price: 40 }),
    expected: 'quiet',
  },
  onRequest('Delivery'),
  onRequest('Fabric sample'),
  onRequest('Refurbished'),
  onRequest('Clubcard'),
  {
    id: 'fabric-sample-offer',
    kind: 'price',
    before: jsonLd({ price: 12 }),
    after: jsonLd({ price: 5, extra: { name: 'Fabric sample' } }),
    expected: 'quiet',
  },
  {
    id: 'sale-starts-later',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({ price: 72, extra: { validFrom: '2999-01-01' } }),
    expected: 'quiet',
  },
  {
    id: 'drop-with-old-end-date',
    kind: 'price',
    before: jsonLd({ price: 120, extra: { priceValidUntil: '2020-12-31' } }),
    after: jsonLd({ price: 72, extra: { priceValidUntil: '2020-12-31' } }),
    expected: 'ping',
  },
  {
    id: 'price-now-without-tax',
    kind: 'price',
    before: jsonLd({ price: 120, extra: { valueAddedTaxIncluded: true } }),
    after: jsonLd({ price: 100, extra: { valueAddedTaxIncluded: false } }),
    expected: 'quiet',
  },
  {
    id: 'only-in-the-shop',
    kind: 'availability',
    before: jsonLd(soldOut),
    after: jsonLd({ price: 90, stock: 'InStoreOnly' }),
    expected: 'quiet',
  },
  {
    id: 'rating-beside-microdata-price',
    kind: 'price',
    before: script({ '@type': 'Product', name: 'Kettle 1.7 l' }, microdata('49,00 €')),
    after: script({ '@type': 'Product', name: 'Kettle 1.7 l' }, microdata('29,00 €')),
    expected: 'ping',
  },
  {
    id: 'product-now-used',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: jsonLd({
      price: 72,
      product: { itemCondition: 'https://schema.org/UsedCondition' },
    }),
    expected: 'quiet',
  },
  {
    id: 'only-meta-tags-left',
    kind: 'price',
    before: jsonLd({ price: 120 }),
    after: metaTags('72.00', 'EUR', 'Trail shoe'),
    expected: 'quiet',
  },
  {
    id: 'other-size-without-sku',
    kind: 'price',
    before: jsonLd({ name: 'Merino wool blanket, hand woven, large', sku: null, price: 120 }),
    after: jsonLd({ name: 'Merino wool blanket, hand woven, small', sku: null, price: 72 }),
    expected: 'quiet',
  },
]
