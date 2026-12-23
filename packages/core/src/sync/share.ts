import { PostgrestError, type SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { type PinDb, updatePin } from '../db.ts'
import { shareUrl } from '../privacy/index.ts'

const shareSchema = z.object({
  title: z.string(),
  summary: z.string(),
  // Anyone with an account can store a share, and the page links to this.
  url: z.url({ protocol: /^https?$/ }),
  created_at: z.string(),
})

export interface Share {
  title: string
  summary: string
  url: string
  createdAt: string
}

/** Makes the title, summary and cleaned URL public. Returns the share id. Repeating it is safe. */
export async function createShare(
  supabase: SupabaseClient,
  db: PinDb,
  pinId: string,
): Promise<string> {
  const existing = await db.pins.get(pinId)
  // Stored before it is public, so an interrupted share can still be found and deleted.
  const shareId = existing?.shareId ?? crypto.randomUUID()
  const pin = existing?.shareId ? existing : await updatePin(db, pinId, { shareId })
  if (!pin) throw new Error('The pin no longer exists')

  const { error, status } = await supabase.from('shares').insert({
    id: shareId,
    // Cutting an emoji in half leaves text that Postgres refuses.
    title: pin.title.slice(0, 500).toWellFormed(),
    summary: pin.summary.slice(0, 2000).toWellFormed(),
    url: shareUrl(pin.url),
  })
  if (!error || error.code === '23505') return shareId
  // The server said no, so nothing is public. Without an answer it might be: keep the id.
  if (!existing?.shareId && status >= 400 && status < 500) {
    await updatePin(db, pinId, { shareId: null })
  }
  throw new PostgrestError(error)
}

export async function deleteShare(
  supabase: SupabaseClient,
  db: PinDb,
  pinId: string,
): Promise<void> {
  const pin = await db.pins.get(pinId)
  if (!pin?.shareId) return
  await supabase.from('shares').delete().eq('id', pin.shareId).throwOnError()
  await updatePin(db, pinId, { shareId: null })
}

/** Needs no sign-in. Null when there is no such share. */
export async function getShare(supabase: SupabaseClient, id: string): Promise<Share | null> {
  if (!z.uuid().safeParse(id).success) return null
  const { data } = await supabase.rpc('get_share', { id }).maybeSingle().throwOnError()
  if (!data) return null
  const { created_at, ...share } = shareSchema.parse(data)
  return { ...share, createdAt: created_at }
}
