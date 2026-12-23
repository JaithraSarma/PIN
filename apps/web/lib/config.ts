export interface CloudConfig {
  supabaseUrl: string
  /** The public key. There is no other key anywhere in this app. */
  anonKey: string
}

/** For the server. Null when this copy has no cloud. Read at run time, so the build needs neither. */
export function readCloudConfig(): CloudConfig | null {
  const { SUPABASE_URL: supabaseUrl, SUPABASE_ANON_KEY: anonKey } = process.env
  return supabaseUrl && anonKey ? { supabaseUrl, anonKey } : null
}
