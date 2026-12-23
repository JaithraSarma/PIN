import type { Pin, Watch } from '../types.ts'

// Shared by the tests in this folder.

/** A valid uuid that sorts by its number. */
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export function testPin(overrides: Partial<Pin> = {}): Pin {
  return {
    id: uuid(1),
    url: 'https://example.com/1',
    hostname: 'example.com',
    title: 'Title',
    summary: '',
    entities: [],
    text: 'text',
    selection: null,
    source: 'page',
    why: null,
    pinnedAt: 1,
    updatedAt: 10,
    structured: 'pending',
    product: null,
    eventAt: null,
    suggestedWatch: null,
    watch: null,
    shareId: null,
    vectors: null,
    ...overrides,
  }
}

export function testWatch(overrides: Partial<Watch> = {}): Watch {
  return {
    id: 'w1',
    kind: 'price',
    deviceId: 'd1',
    armedAt: 1,
    baseline: null,
    dropPercent: 5,
    eventAt: null,
    state: 'armed',
    firedAt: null,
    change: null,
    ...overrides,
  }
}
