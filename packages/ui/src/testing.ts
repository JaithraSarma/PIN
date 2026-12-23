import type { Pin, Watch } from '@pin/core/types'

export function pin(overrides: Partial<Pin> & { id: string }): Pin {
  const hostname = overrides.hostname ?? 'example.com'
  return {
    url: `https://${hostname}/${overrides.id}`,
    hostname,
    title: overrides.id,
    summary: '',
    entities: [],
    text: '',
    selection: null,
    source: 'page',
    why: null,
    pinnedAt: 0,
    updatedAt: 0,
    structured: 'local',
    product: null,
    eventAt: null,
    suggestedWatch: null,
    watch: null,
    shareId: null,
    vectors: null,
    ...overrides,
  }
}

export function watch(overrides: Partial<Watch> = {}): Watch {
  return {
    id: 'watch',
    kind: 'price',
    deviceId: 'here',
    armedAt: 0,
    baseline: { name: 'Lamp', priceMinor: 12000, currency: 'EUR', inStock: true, sku: null },
    dropPercent: 10,
    eventAt: null,
    state: 'armed',
    firedAt: null,
    change: null,
    ...overrides,
  }
}
