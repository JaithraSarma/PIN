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

/** A public page of the signed-in user. Its pin may be gone, or may not know about it. */
export interface OwnShare extends Share {
  id: string
}

export class ShareLimitError extends Error {
  override name = 'ShareLimitError'
}

function toShare({ created_at, ...share }: z.infer<typeof shareSchema>): Share {
  return { ...share, createdAt: created_at }
}

/**
 * Makes the title, summary and cleaned URL public. Returns the share id. Repeating it is safe.
 * Throws a ShareLimitError when the account has too many.
 */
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
  if (error.code === 'PIN01') {
    // The limit is checked before the duplicate, so a page that is already public lands here too.
    if (existing?.shareId && (await getShare(supabase, shareId))) return shareId
    throw new ShareLimitError(error.message)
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
  await deleteShareById(supabase, db, pin.shareId)
}

/** Works without a pin, unlike `deleteShare`. Throws if the page is still public afterwards. */
export async function deleteShareById(
  supabase: SupabaseClient,
  db: PinDb,
  shareId: string,
): Promise<void> {
  await supabase.from('shares').delete().eq('id', shareId).throwOnError()
  // Row security makes deleting another account's share do nothing, without an error.
  if (await getShare(supabase, shareId)) {
    throw new Error('The page was shared from another account')
  }
  const pinIds = await db.pins.filter((pin) => pin.shareId === shareId).primaryKeys()
  for (const id of pinIds) await updatePin(db, id, { shareId: null })
}

/**
 * Every public page of the signed-in user, newest first. This is the full list: a pin loses its
 * `shareId` when a device that did not know about the share edits it later.
 */
export async function listShares(supabase: SupabaseClient): Promise<OwnShare[]> {
  const { data } = await supabase
    .from('shares')
    .select('id, title, summary, url, created_at')
    .order('created_at', { ascending: false })
    .throwOnError()
  const rows = z.array(shareSchema.extend({ id: z.string() })).parse(data)
  return rows.map(({ id, ...row }) => ({ id, ...toShare(row) }))
}

/** Needs no sign-in. Null when there is no such share. */
export async function getShare(supabase: SupabaseClient, id: string): Promise<Share | null> {
  if (!z.uuid().safeParse(id).success) return null
  const { data } = await supabase.rpc('get_share', { id }).maybeSingle().throwOnError()
  return data ? toShare(shareSchema.parse(data)) : null
}
