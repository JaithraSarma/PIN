import type { SupportedStorage } from '@supabase/supabase-js'
import type { PinDb } from '../db.ts'

/** Pass as `auth.storage` to `createClient`. Service workers have no localStorage. */
export function authStorage(db: PinDb): SupportedStorage {
  return {
    getItem: async (key) => ((await db.settings.get(`auth:${key}`))?.value as string) ?? null,
    setItem: async (key, value) => {
      await db.settings.put({ key: `auth:${key}`, value })
    },
    removeItem: (key) => db.settings.delete(`auth:${key}`),
  }
}
