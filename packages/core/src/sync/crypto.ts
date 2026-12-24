import { argon2id } from 'hash-wasm'
import { z } from 'zod'
import { EMBEDDING_DIM, MIN_PASSPHRASE_LENGTH, type Pin } from '../types.ts'

/** The vault row. Only the passphrase can unwrap its key. */
export const vaultSchema = z.object({
  v: z.number(),
  salt: z.string(),
  wrapped_key: z.string(),
  wrap_iv: z.string(),
})
export type Vault = z.infer<typeof vaultSchema>

export const rowSchema = z.object({
  pin_id: z.string(),
  updated_at: z.number(),
  iv: z.string(),
  ciphertext: z.string(),
})
export type Row = z.infer<typeof rowSchema>

export type VaultProblem = 'weak-passphrase' | 'wrong-passphrase' | 'exists' | 'missing' | 'too-new'

export class VaultError extends Error {
  override name = 'VaultError'
  readonly reason: VaultProblem
  constructor(reason: VaultProblem) {
    super(`Vault: ${reason}`)
    this.reason = reason
  }
}

// Fixed here and tied to the version. Read from the server, they could be lowered by it.
const VAULT_VERSION = 1
const ARGON2 = { memorySize: 64 * 1024, iterations: 3, parallelism: 1, hashLength: 32 }

const KEY_ALGORITHM = 'AES-GCM'

type Bytes = Uint8Array<ArrayBuffer>

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function fromBase64(text: string): Bytes {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0))
}

function importKey(raw: Bytes): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, KEY_ALGORITHM, false, ['encrypt', 'decrypt'])
}

async function seal(key: CryptoKey, plain: Bytes, context: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const additionalData = new TextEncoder().encode(context)
  const sealed = await crypto.subtle.encrypt(
    { name: KEY_ALGORITHM, iv, additionalData },
    key,
    plain,
  )
  return { iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(sealed)) }
}

async function open(
  key: CryptoKey,
  iv: string,
  ciphertext: string,
  context: string,
): Promise<Bytes> {
  const additionalData = new TextEncoder().encode(context)
  const plain = await crypto.subtle.decrypt(
    { name: KEY_ALGORITHM, iv: fromBase64(iv), additionalData },
    key,
    fromBase64(ciphertext),
  )
  return new Uint8Array(plain)
}

// Keyboards differ in how they compose accents, so the same passphrase can arrive as other bytes.
async function deriveKey(passphrase: string, salt: Bytes): Promise<CryptoKey> {
  const password = passphrase.normalize('NFKC')
  const raw = await argon2id({ ...ARGON2, password, salt, outputType: 'binary' })
  return importKey(new Uint8Array(raw))
}

const VAULT_CONTEXT = `vault:${VAULT_VERSION}`

export async function sealNewVault(passphrase: string): Promise<{ vault: Vault; key: CryptoKey }> {
  if ([...passphrase.normalize('NFKC')].length < MIN_PASSPHRASE_LENGTH) {
    throw new VaultError('weak-passphrase')
  }
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const raw = crypto.getRandomValues(new Uint8Array(32))
  const wrapped = await seal(await deriveKey(passphrase, salt), raw, VAULT_CONTEXT)
  return {
    vault: {
      v: VAULT_VERSION,
      salt: toBase64(salt),
      wrapped_key: wrapped.ciphertext,
      wrap_iv: wrapped.iv,
    },
    key: await importKey(raw),
  }
}

export async function openVault(passphrase: string, vault: Vault): Promise<CryptoKey> {
  if (vault.v !== VAULT_VERSION) throw new VaultError('too-new')
  const wrappingKey = await deriveKey(passphrase, fromBase64(vault.salt))
  const raw = await open(wrappingKey, vault.wrap_iv, vault.wrapped_key, VAULT_CONTEXT).catch(() => {
    throw new VaultError('wrong-passphrase')
  })
  return importKey(raw)
}

const count = z.number().int()

// Unknown fields are kept everywhere in a pin. A newer version of Pin may have added them, and this
// device would delete them for all others with its next edit. docs/CONTRIBUTING.md has the rules.
const productSchema = z.looseObject({
  name: z.string(),
  priceMinor: count.nullable(),
  currency: z.string().nullable(),
  inStock: z.boolean().nullable(),
  sku: z.string().nullable(),
})
const watchKind = z.enum(['price', 'availability', 'event'])

const vectorsSchema = z
  .base64()
  .transform((text) => new Int8Array(fromBase64(text).buffer))
  .refine((vectors) => vectors.length % EMBEDDING_DIM === 0)

// The id and updatedAt are not in here: they come from the row, which the encryption vouches for.
const fieldsSchema = z.looseObject({
  // Cards link to this address.
  url: z.url({ protocol: /^https?$/ }),
  hostname: z.string(),
  title: z.string(),
  summary: z.string(),
  entities: z.array(
    z.looseObject({
      type: z.enum(['product', 'person', 'organization', 'work', 'topic', 'place', 'event']),
      name: z.string(),
    }),
  ),
  text: z.string(),
  selection: z.string().nullable(),
  earlierSelections: z.array(z.string()).optional(),
  source: z.enum(['page', 'selection', 'auto']),
  why: z.looseObject({ score: z.number(), reasons: z.array(z.string()) }).nullable(),
  pinnedAt: count,
  structured: z.enum(['pending', 'model', 'local']),
  product: productSchema.nullable(),
  eventAt: count.nullable(),
  suggestedWatch: watchKind.nullable(),
  watch: z
    .looseObject({
      id: z.string(),
      kind: watchKind,
      deviceId: z.string(),
      armedAt: count,
      baseline: productSchema.nullable(),
      dropPercent: z.number(),
      eventAt: count.nullable(),
      state: z.enum(['armed', 'fired']),
      firedAt: count.nullable(),
      change: z.string().nullable(),
    })
    .nullable(),
  shareId: z.string().nullable(),
  vectors: vectorsSchema.nullable(),
  restored: z.literal(true).optional(),
})
/** These mean something next to the content of a pin, so in it they can only be a mistake or a trick. */
export const contentSchema = fieldsSchema.transform(
  ({ id: _id, updatedAt: _updatedAt, deleted: _deleted, ...content }) => content,
)
const deletedSchema = z.object({ deleted: z.literal(true) })

// Binds a ciphertext to its row, so the server cannot swap two pins or pass off an old one as new.
function pinContext(id: string, updatedAt: number): string {
  return `pin:1:${id}:${updatedAt}`
}

async function pipe(bytes: Bytes, through: CompressionStream | DecompressionStream) {
  const stream = new Blob([bytes]).stream().pipeThrough(through)
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** What `contentSchema` reads back, once it has been through JSON. */
export function serializeContent(pin: Pin) {
  const { id: _id, updatedAt: _updatedAt, vectors, ...content } = pin
  const bytes = vectors && new Uint8Array(vectors.buffer, vectors.byteOffset, vectors.byteLength)
  return { ...content, vectors: bytes && toBase64(bytes) }
}

/** Pass null as the pin to record its deletion, which the server cannot forge. */
export async function encryptPin(
  key: CryptoKey,
  id: string,
  updatedAt: number,
  pin: Pin | null,
): Promise<Row> {
  let payload: object = { deleted: true }
  if (pin) payload = serializeContent(pin)
  const json = new TextEncoder().encode(JSON.stringify(payload))
  const packed = await pipe(json, new CompressionStream('gzip'))
  return {
    pin_id: id,
    updated_at: updatedAt,
    ...(await seal(key, packed, pinContext(id, updatedAt))),
  }
}

/** Null means the pin was deleted. Throws when the row was altered or is not a valid pin. */
export async function decryptPin(key: CryptoKey, row: Row): Promise<Pin | null> {
  const packed = await open(key, row.iv, row.ciphertext, pinContext(row.pin_id, row.updated_at))
  const json = new TextDecoder().decode(await pipe(packed, new DecompressionStream('gzip')))
  const payload: unknown = JSON.parse(json)
  if (deletedSchema.safeParse(payload).success) return null
  return { ...contentSchema.parse(payload), id: row.pin_id, updatedAt: row.updated_at }
}
