export { StructureError, type StructureErrorCode, structureWithGroq } from './groq.ts'
/** What comes of the user's key. `no-consent`: Firefox lets them take back the permission to send data. */
export type GroqStatus = 'no-key' | 'ready' | 'bad-key' | 'waiting' | 'no-consent'
export { type Structured, structureLocally } from './local.ts'
