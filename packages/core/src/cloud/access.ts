import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { PinDb } from '../db.ts'
import { authStorage } from '../sync/index.ts'
import type { CloudOptions } from './index.ts'

const TIMEOUT_MS = 30_000

/**
 * The only two ways to the client. A new client renews an expired session at once, so merely
 * creating one can already send something.
 */
export function createAccess(db: PinDb, { supabaseUrl, anonKey, hasConsent }: CloudOptions) {
  let client: SupabaseClient | null = null

  function connect(): SupabaseClient {
    client ??= createClient(supabaseUrl, anonKey, {
      auth: {
        storage: authStorage(db),
        // Workers and hidden pages sleep through timers. The session is renewed when it is next used.
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: (input, init) =>
          fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(TIMEOUT_MS) }),
      },
    })
    return client
  }

  return {
    /** Null without consent. */
    withConsent: async () => (!hasConsent || (await hasConsent()) ? connect() : null),
    /** For signing out, and for finding and deleting what is in the cloud. ADR 0006 allows it. */
    forTakedown: connect,
  }
}
