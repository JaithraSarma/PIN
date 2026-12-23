import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { text } from 'node:stream/consumers'
import { createDatabase } from '../../../supabase/tests/database.ts'
import { FakeSupabase } from '../../../supabase/tests/server.ts'
import { CLOUD, CODE } from './addresses.ts'

/**
 * Stands in for a Supabase project: sign-in by code, and the real migration with its row level
 * security in PGlite. An address always leads to the same user.
 */
const database = await createDatabase()

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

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

function readUser(authorization = ''): string | null {
  const payload = authorization.split('.')[1]
  return payload ? JSON.parse(Buffer.from(payload, 'base64url').toString()).sub : null
}

async function answer(url: URL, method: string, authorization: string | undefined, body: string) {
  if (url.pathname === '/') return new Response('ready')
  if (url.pathname === '/auth/v1/otp') return Response.json({})
  if (url.pathname === '/auth/v1/verify') {
    const { email, token } = JSON.parse(body)
    if (token === CODE) return Response.json(await signIn(email))
    return Response.json({ error_code: 'otp_expired', msg: 'Expired' }, { status: 403 })
  }
  return new FakeSupabase(database, readUser(authorization)).fetch(url, {
    method,
    body: body || null,
  })
}

createServer(async (request, response) => {
  response.setHeader('access-control-allow-origin', '*')
  response.setHeader(
    'access-control-allow-headers',
    request.headers['access-control-request-headers'] ?? '*',
  )
  response.setHeader('access-control-allow-methods', 'GET, POST, DELETE')
  if (request.method === 'OPTIONS') return response.end()
  const url = new URL(request.url ?? '/', CLOUD)
  const { authorization } = request.headers
  const result = await answer(url, request.method ?? 'GET', authorization, await text(request))
  response.writeHead(result.status, { 'content-type': result.headers.get('content-type') ?? '' })
  response.end(await result.text())
}).listen(new URL(CLOUD).port)
