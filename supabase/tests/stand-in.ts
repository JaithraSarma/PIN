import { createHash } from 'node:crypto'
import { createDatabase } from './database.ts'
import { FakeSupabase } from './server.ts'

interface StandInRequest {
  url: URL
  method: string
  authorization: string | undefined
  body: string
}

/**
 * Stands in for a whole Supabase project: sign-in by code, and the real migration with its row
 * level security in PGlite. An address always leads to the same user. Every email holds `code`.
 */
export async function createStandIn(code: string) {
  const database = await createDatabase()

  async function signIn(email: string) {
    const hash = createHash('md5').update(email).digest('hex')
    const id = hash.replace(/^(.{8})(.{3}).(.{3}).(.{3}).{2}(.{12})$/, '$1-$20-4$3-8$4-$5')
    await database.query('insert into auth.users values ($1) on conflict do nothing', [id])
    const expires_at = Math.floor(Date.now() / 1000) + 3600
    return {
      access_token: `${encode({ alg: 'HS256' })}.${encode({ sub: id, exp: expires_at })}.c2ln`,
      refresh_token: email,
      token_type: 'bearer',
      expires_in: 3600,
      expires_at,
      user: { id, email },
    }
  }

  return {
    async answer({ url, method, authorization, body }: StandInRequest): Promise<Response> {
      if (url.pathname === '/') return new Response('ready')
      if (url.pathname === '/auth/v1/otp') return Response.json({})
      if (url.pathname === '/auth/v1/verify') {
        const { email, token } = JSON.parse(body)
        if (token === code) return Response.json(await signIn(email))
        return Response.json({ error_code: 'otp_expired', msg: 'Expired' }, { status: 403 })
      }
      return new FakeSupabase(database, readUser(authorization)).fetch(url, {
        method,
        body: body || null,
      })
    },
    /** What the server holds, as its owner could read it. */
    async count(table: 'auth.users' | 'vaults' | 'pins' | 'shares'): Promise<number> {
      const { rows } = await database.query<{ n: number }>(`select count(*)::int n from ${table}`)
      return rows[0]?.n ?? 0
    },
  }
}

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

function readUser(authorization = ''): string | null {
  const payload = authorization.split('.')[1]
  return payload ? JSON.parse(Buffer.from(payload, 'base64url').toString()).sub : null
}
