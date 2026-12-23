import type { PGlite } from '@electric-sql/pglite'
import { queryAs } from './database.ts'

export interface Call {
  method: string
  path: string
}

/**
 * A `fetch` that answers supabase-js from PGlite, for the few requests Pin makes. This way the sync
 * tests run against the real migration, with its roles and row level security.
 */
export class FakeSupabase {
  readonly calls: Call[] = []
  /** Throw here to lose a request before it arrives, or return a Response to answer it. */
  before: (call: Call) => Response | undefined | Promise<Response | undefined> = () => undefined
  /** Throw here to lose the answer to a request that was carried out. */
  after: (call: Call) => void | Promise<void> = () => {}

  readonly #database: PGlite
  readonly #user: string | null

  constructor(database: PGlite, user: string | null) {
    this.#database = database
    this.#user = user
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const call = { method: init?.method ?? 'GET', path: url.pathname.replace('/rest/v1/', '') }
    this.calls.push(call)
    const answer = await this.before(call)
    if (answer) return answer
    let response: Response
    try {
      response = Response.json(await this.#answer(call, url.searchParams, init?.body))
    } catch (error) {
      const { code, message } = error as { code: string; message: string }
      response = Response.json({ code, message, details: null, hint: null }, { status: 400 })
    }
    await this.after(call)
    return response
  }

  async #answer({ method, path }: Call, search: URLSearchParams, body: unknown): Promise<unknown> {
    const json = typeof body === 'string' ? JSON.parse(body) : {}
    const run = (sql: string, params: unknown[] = []) =>
      queryAs<Record<string, unknown>>(this.#database, this.#user, sql, params)

    if (path === '/auth/v1/logout') return {}
    if (path === 'rpc/push_pins') {
      const [row] = await run('select push_pins($1) as result', [JSON.stringify(json.rows)])
      return row?.result
    }
    if (path === 'rpc/get_share') return run('select * from get_share($1)', [json.id])
    if (path === 'rpc/delete_me') {
      await run('select delete_me()')
      return null
    }
    if (method === 'POST') {
      const names = Object.keys(json)
      const places = names.map((_, index) => `$${index + 1}`)
      await run(`insert into ${path} (${names}) values (${places})`, Object.values(json))
      return null
    }

    const conditions = ['true']
    const params: unknown[] = []
    for (const [column, filter] of search) {
      const [, operator, value = ''] = /^(eq|gt|in)\.(.*)$/.exec(filter) ?? []
      if (!operator) continue
      params.push(operator === 'in' ? value.slice(1, -1).split(',') : value)
      const place = `$${params.length}`
      const tests = { eq: `= ${place}`, gt: `> ${place}`, in: `= any(${place})` }
      conditions.push(`${column} ${tests[operator as keyof typeof tests]}`)
    }
    const where = `from ${path} where ${conditions.join(' and ')}`
    if (method === 'DELETE') return run(`delete ${where}`, params)
    const order = search.has('order') ? `order by ${search.get('order')?.replace('.', ' ')}` : ''
    const limit = search.has('limit') ? `limit ${search.get('limit')}` : ''
    return run(`select ${search.get('select')} ${where} ${order} ${limit}`, params)
  }
}
