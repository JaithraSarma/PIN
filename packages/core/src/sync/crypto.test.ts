import * as fc from 'fast-check'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Pin } from '../types.ts'
import {
  decryptPin,
  encryptPin,
  openVault,
  type Row,
  sealNewVault,
  type Vault,
  VaultError,
} from './crypto.ts'
import { testPin, testWatch, uuid } from './testing.ts'
import released from './version-1.json'

const PASSPHRASE = 'correct horse battery'

let vault: Vault
let key: CryptoKey

beforeAll(async () => {
  ;({ vault, key } = await sealNewVault(PASSPHRASE))
})

const full = testPin({
  entities: [{ type: 'product', name: 'Desk' }],
  selection: 'a quote',
  earlierSelections: ['an older quote'],
  source: 'auto',
  why: { score: 0.75, reasons: ['read for 2 minutes'] },
  product: { name: 'Desk', priceMinor: 12_000, currency: 'EUR', inStock: true, sku: null },
  eventAt: 5,
  suggestedWatch: 'price',
  watch: testWatch({ state: 'fired', firedAt: 3, change: 'EUR 120.00 to EUR 72.00' }),
  shareId: uuid(9),
  vectors: new Int8Array(384).map((_, index) => index - 128),
})

const flip = (base64: string, at: number) => {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
  const index = at % bytes.length
  bytes[index] = (bytes[index] as number) ^ 1
  return btoa(String.fromCharCode(...bytes))
}

describe('vault', () => {
  it('opens with the same passphrase and decrypts what the first device wrote', async () => {
    const row = await encryptPin(key, full.id, full.updatedAt, full)
    expect(await decryptPin(await openVault(PASSPHRASE, vault), row)).toEqual(full)
  })

  it('refuses another passphrase or an altered vault', async () => {
    const wrong = { reason: 'wrong-passphrase' }
    await expect(openVault('correct horse batterz', vault)).rejects.toMatchObject(wrong)
    for (const field of ['salt', 'wrapped_key', 'wrap_iv'] as const) {
      const altered = { ...vault, [field]: flip(vault[field], 0) }
      await expect(openVault(PASSPHRASE, altered), field).rejects.toMatchObject(wrong)
    }
  })

  it('refuses a version it does not know', async () => {
    await expect(openVault(PASSPHRASE, { ...vault, v: 2 })).rejects.toMatchObject({
      reason: 'too-new',
    })
  })

  it('needs 12 characters, counting an emoji as one', async () => {
    await expect(sealNewVault('elevenchars')).rejects.toBeInstanceOf(VaultError)
    await expect(sealNewVault('😀'.repeat(11))).rejects.toMatchObject({ reason: 'weak-passphrase' })
  })

  it('accepts accents typed on another keyboard', async () => {
    const sealed = await sealNewVault('caf\u00e9 au lait 12')
    await expect(openVault('cafe\u0301 au lait 12', sealed.vault)).resolves.toBeDefined()
  })

  it('is new every time and never hands out the raw key', async () => {
    const second = await sealNewVault(PASSPHRASE)
    expect(second.vault.salt).not.toBe(vault.salt)
    expect(second.vault.wrapped_key).not.toBe(vault.wrapped_key)
    for (const candidate of [key, await openVault(PASSPHRASE, vault)]) {
      expect(candidate.extractable).toBe(false)
      await expect(crypto.subtle.exportKey('raw', candidate)).rejects.toThrow()
    }
  })

  // A change here locks everyone out of their vault, so it needs a new version.
  it('still opens a vault made by the first release', async () => {
    const released: Vault = {
      v: 1,
      salt: 'jEFNlneB6ZgtN8h8xyKSsw==',
      wrapped_key: 'nI3dttODscUOyqoLwerVAGov4WN0La3VuaEyL5Qu9+SBtMy8lWnlsIqF6MdOYedT', // gitleaks:allow
      wrap_iv: '9AAU3Ar+tEjrsUpx',
    }
    await expect(openVault(PASSPHRASE, released)).resolves.toBeDefined()
  })
})

const text = fc.string({ unit: 'grapheme' })
const pins: fc.Arbitrary<Pin> = fc
  .record({
    id: fc.uuid(),
    updatedAt: fc.nat(),
    url: fc.webUrl({ withQueryParameters: true }),
    title: text,
    text,
    selection: fc.option(text),
    earlierSelections: fc.option(fc.array(text), { nil: undefined }),
    entities: fc.array(fc.record({ type: fc.constant('topic' as const), name: text })),
    vectors: fc.option(
      fc.int8Array({ minLength: 384, maxLength: 384 }).map((vectors) => new Int8Array(vectors)),
    ),
  })
  .map(testPin)

describe('pin', () => {
  it('comes back unchanged', async () => {
    await fc.assert(
      fc.asyncProperty(pins, async (pin) => {
        expect(await decryptPin(key, await encryptPin(key, pin.id, pin.updatedAt, pin))).toEqual(
          pin,
        )
      }),
    )
  })

  it('keeps vectors that are a view into a larger buffer', async () => {
    const vectors = new Int8Array(1000).fill(7).subarray(10, 394)
    const row = await encryptPin(key, full.id, 1, { ...full, vectors })
    expect((await decryptPin(key, row))?.vectors).toEqual(new Int8Array(384).fill(7))
  })

  it('comes back as null when deleted, and the row does not say so', async () => {
    const row = await encryptPin(key, full.id, 5, null)
    expect(await decryptPin(key, row)).toBeNull()
    expect(Object.keys(row).sort()).toEqual(['ciphertext', 'iv', 'pin_id', 'updated_at'])
    expect(JSON.stringify(row)).not.toContain('deleted')
  })

  it('never uses an iv twice', async () => {
    const rows = await Promise.all(Array.from({ length: 50 }, () => encryptPin(key, 'a', 1, null)))
    expect(new Set(rows.map((row) => row.iv)).size).toBe(50)
  })

  it('fails when any part of the row was changed', async () => {
    const row = await encryptPin(key, full.id, full.updatedAt, full)
    const altered: fc.Arbitrary<Row> = fc.oneof(
      fc.nat().map((at) => ({ ...row, ciphertext: flip(row.ciphertext, at) })),
      fc.nat().map((at) => ({ ...row, iv: flip(row.iv, at) })),
      fc.nat().map((n) => ({ ...row, updated_at: row.updated_at + 1 + n })),
      fc.uuid().map((pin_id) => ({ ...row, pin_id })),
      fc.constant({ ...row, ciphertext: '' }),
      fc.constant({ ...row, ciphertext: 'not base64!' }),
    )
    await fc.assert(
      fc.asyncProperty(altered, async (bad) => {
        await expect(decryptPin(key, bad)).rejects.toThrow()
      }),
    )
  })

  it('fails under another key', async () => {
    const other = await sealNewVault(PASSPHRASE)
    await expect(decryptPin(other.key, await encryptPin(key, 'a', 1, full))).rejects.toThrow()
  })

  it.each([
    ['a script URL', { url: 'javascript:alert(1)' }],
    ['a missing title', { title: undefined }],
    ['an unknown source', { source: 'other' }],
    ['cut off vectors', { vectors: new Int8Array(383) }],
  ])('fails on %s, even when encrypted correctly', async (_, change) => {
    const row = await encryptPin(key, 'a', 1, { ...full, ...change } as Pin)
    await expect(decryptPin(key, row)).rejects.toThrow()
  })

  it('keeps fields that it does not know, on the pin and inside its parts', async () => {
    const newer = {
      ...full,
      note: { text: 'from a newer version' },
      watch: { ...full.watch, repeat: true },
      product: { ...full.product, brand: 'Oak' },
    } as Pin
    expect(await decryptPin(key, await encryptPin(key, full.id, 1, newer))).toEqual({
      ...newer,
      updatedAt: 1,
    })
  })

  it('takes only a real deletion for one', async () => {
    const row = await encryptPin(key, full.id, 1, { ...full, deleted: false } as Pin)
    expect(await decryptPin(key, row)).toEqual({ ...full, updatedAt: 1 })
  })

  // A change that breaks this makes the pins that people have in the cloud unreadable.
  it('still reads a row written by the first release', async () => {
    const raw = new Uint8Array(32).fill(7)
    const known = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
    expect(await decryptPin(known, released.row)).toMatchObject({
      title: 'Arc lamp',
      watch: { state: 'armed', baseline: { sku: 'L1' } },
      vectors: new Int8Array(384).fill(5),
    })
  })
})
