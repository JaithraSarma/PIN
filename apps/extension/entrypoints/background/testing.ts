import type { PageExtract, Pin, Product } from '@pin/core/types'

// Shared by the tests in this folder.

export const lamp: Product = {
  name: 'Arc lamp',
  priceMinor: 12_000,
  currency: 'EUR',
  inStock: true,
  sku: 'L1',
}

export function testPage(overrides: Partial<PageExtract> = {}): PageExtract {
  return {
    url: 'https://example.com/a',
    title: 'How glass works',
    description: 'Glass is an amorphous solid.',
    siteName: null,
    text: 'Glass is an amorphous solid. Its atoms never form a lattice.',
    wordCount: 10,
    selection: null,
    product: null,
    eventAt: null,
    ...overrides,
  }
}

export function testPin(id: string, overrides: Partial<Pin> = {}): Omit<Pin, 'updatedAt'> {
  return {
    id,
    url: `https://shop.example/${id}`,
    hostname: 'shop.example',
    title: 'Arc lamp',
    summary: 'A lamp.',
    entities: [],
    text: 'A lamp with an arc.',
    selection: null,
    source: 'page',
    why: null,
    pinnedAt: 1,
    structured: 'local',
    product: lamp,
    eventAt: null,
    suggestedWatch: 'price',
    watch: null,
    shareId: null,
    vectors: null,
    ...overrides,
  }
}

/** A promise that stays open, like the work of a worker the browser has stopped. */
export const never = new Promise<never>(() => {})
