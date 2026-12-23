import { createCloud } from '@pin/core/cloud'
import { PinDb, savePin } from '@pin/core/db'
import type { Pin } from '@pin/core/types'
import { ANON_KEY, APP, CLOUD, CODE } from './addresses.ts'

export const PASSPHRASE = 'correct horse battery'

const DAY = 24 * 60 * 60 * 1000

export function makePin(
  changes: Partial<Pin> & Pick<Pin, 'title' | 'text'>,
): Omit<Pin, 'updatedAt'> {
  const id = crypto.randomUUID()
  return {
    id,
    url: `https://materials.example/${id}`,
    hostname: 'materials.example',
    summary: '',
    entities: [],
    selection: null,
    source: 'page',
    why: null,
    pinnedAt: Date.now(),
    structured: 'local',
    product: null,
    eventAt: null,
    suggestedWatch: null,
    watch: null,
    shareId: null,
    vectors: new Int8Array(384).fill(6),
    ...changes,
  }
}

export const PINS = [
  makePin({
    title: 'Does glass flow? The myth of the melting window',
    summary:
      'Old panes are thicker at the bottom because of how they were made, not because glass flows.',
    text: 'Visitors to old cathedrals are often told that the windows are thicker at the bottom because glass is a very slow liquid. It is not. The panes were uneven from the day they were made.',
    entities: [{ type: 'topic', name: 'Crown glass' }],
  }),
  makePin({
    title: 'When to prune an old apple tree',
    summary: 'Prune in late winter and never take more than a quarter of the crown.',
    text: 'Prune an old apple tree in late winter, before the buds open. Take out dead wood first. Never remove more than a quarter of the crown in one year.',
    url: 'https://garden.example/apple',
    hostname: 'garden.example',
    pinnedAt: Date.now() - 4 * DAY,
  }),
  makePin({
    title: 'Arc lamp, brass',
    summary: 'A floor lamp with a marble foot.',
    text: 'A floor lamp with a brass arc and a marble foot. Delivered in two weeks.',
    url: 'https://lumen.example/arc',
    hostname: 'lumen.example',
    pinnedAt: Date.now() - 40 * DAY,
    product: { name: 'Arc lamp', priceMinor: 12_000, currency: 'EUR', inStock: true, sku: 'L1' },
    suggestedWatch: 'price',
    watch: {
      id: crypto.randomUUID(),
      kind: 'price',
      deviceId: 'laptop',
      armedAt: 1,
      baseline: { name: 'Arc lamp', priceMinor: 12_000, currency: 'EUR', inStock: true, sku: 'L1' },
      dropPercent: 5,
      eventAt: null,
      state: 'armed',
      firedAt: null,
      change: null,
    },
  }),
]

/** Another device of the same person: the extension's own code, without its interface. */
export async function startExtension(email: string, pins = PINS) {
  const db = new PinDb(crypto.randomUUID())
  const cloud = createCloud(db, { supabaseUrl: CLOUD, anonKey: ANON_KEY, webUrl: APP })
  const must = async (work: Promise<{ ok: boolean }>) => {
    const result = await work
    if (!result.ok) throw new Error(JSON.stringify(result))
  }
  await must(cloud.signIn(email, CODE))
  await must(cloud.createVault(PASSPHRASE))
  for (const pin of pins) await savePin(db, pin)
  await must(cloud.sync())
  return { db, cloud }
}
