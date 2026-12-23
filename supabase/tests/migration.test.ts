import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase, queryAs, resetUsers } from './database.ts'

const ANN = '00000000-0000-4000-8000-00000000000a'
const BEN = '00000000-0000-4000-8000-00000000000b'
const PIN = '10000000-0000-4000-8000-000000000001'
const OTHER = '10000000-0000-4000-8000-000000000002'
const SHARE = '20000000-0000-4000-8000-000000000001'

const DENIED = { code: '42501' }

let database: PGlite

const as = <Row = Record<string, unknown>>(user: string | null, sql: string, params?: unknown[]) =>
  queryAs<Row>(database, user, sql, params)

const createVault = (user: string) =>
  as(user, `insert into vaults (v, salt, wrapped_key, wrap_iv) values (1, 's', 'k', 'i')`)

const row = (pin_id: string, updated_at: number, ciphertext = 'data') => ({
  pin_id,
  updated_at,
  iv: 'iv',
  ciphertext,
})

const STORED = { rejected: [], full: false }

async function push(user: string | null, ...rows: unknown[]): Promise<unknown> {
  const [row] = await as(user, 'select push_pins($1) as result', [JSON.stringify(rows)])
  return row?.result
}

const pins = (user: string) =>
  as(user, 'select pin_id, updated_at, rev, ciphertext from pins order by rev')

beforeAll(async () => {
  database = await createDatabase()
})

beforeEach(async () => {
  await resetUsers(database, [ANN, BEN])
  await createVault(ANN)
  await createVault(BEN)
})

describe('vaults', () => {
  it('shows each user only their own', async () => {
    expect(await as(ANN, 'select user_id from vaults')).toEqual([{ user_id: ANN }])
    await expect(as(null, 'select * from vaults')).rejects.toMatchObject(DENIED)
  })

  it('can be created once and never changed', async () => {
    await expect(createVault(ANN)).rejects.toMatchObject({ code: '23505' })
    await expect(
      as(
        ANN,
        `insert into vaults (v, salt, wrapped_key, wrap_iv) values (1, 's', 'new', 'i')
         on conflict (user_id) do update set wrapped_key = 'new'`,
      ),
    ).rejects.toMatchObject(DENIED)
    await expect(as(ANN, `update vaults set wrapped_key = 'x'`)).rejects.toMatchObject(DENIED)
    await expect(as(ANN, 'update vaults set rev = 99')).rejects.toMatchObject(DENIED)
    await expect(as(ANN, 'delete from vaults')).rejects.toMatchObject(DENIED)
  })

  it('cannot be created for someone else or with a chosen rev', async () => {
    const insert = (column: string, value: unknown) =>
      as(
        ANN,
        `insert into vaults (v, salt, wrapped_key, wrap_iv, ${column}) values (1, 's', 'k', 'i', $1)`,
        [value],
      )
    await expect(insert('user_id', BEN)).rejects.toMatchObject(DENIED)
    await expect(insert('rev', 5)).rejects.toMatchObject(DENIED)
  })
})

describe('pins', () => {
  it('cannot be written directly, whatever the verb', async () => {
    await push(ANN, row(PIN, 1))
    for (const user of [ANN, BEN, null]) {
      for (const sql of [
        `insert into pins values ('${ANN}', '${OTHER}', 1, 9, 'iv', 'x')`,
        `update pins set ciphertext = 'x'`,
        'delete from pins',
        'truncate pins',
      ]) {
        await expect(as(user, sql), sql).rejects.toMatchObject(DENIED)
      }
    }
    expect(await pins(ANN)).toHaveLength(1)
  })

  it('keeps users apart, even for the same pin id', async () => {
    await push(ANN, row(PIN, 1, 'ann'))
    await push(BEN, row(PIN, 5, 'ben'))
    expect(await pins(ANN)).toEqual([{ pin_id: PIN, updated_at: 1, rev: 1, ciphertext: 'ann' }])
    expect(await pins(BEN)).toEqual([{ pin_id: PIN, updated_at: 5, rev: 1, ciphertext: 'ben' }])
    await expect(as(null, 'select * from pins')).rejects.toMatchObject(DENIED)
  })

  it('ignores a user id smuggled into a row', async () => {
    await push(ANN, { ...row(PIN, 1), user_id: BEN, rev: 50 })
    expect(await pins(BEN)).toEqual([])
    expect(await pins(ANN)).toMatchObject([{ rev: 1 }])
  })
})

describe('push_pins', () => {
  it('gives every stored row its own rev', async () => {
    await push(ANN, row(PIN, 1), row(OTHER, 1))
    await push(ANN, row(PIN, 2))
    expect(await pins(ANN)).toMatchObject([
      { pin_id: OTHER, rev: 2 },
      { pin_id: PIN, rev: 3 },
    ])
    expect(await as(ANN, 'select rev from vaults')).toEqual([{ rev: 3 }])
  })

  it('ignores stale and repeated rows', async () => {
    await push(ANN, row(PIN, 5, 'new'))
    expect(await push(ANN, row(PIN, 5, 'repeat'), row(PIN, 4, 'stale'))).toEqual(STORED)
    expect(await pins(ANN)).toEqual([{ pin_id: PIN, updated_at: 5, rev: 1, ciphertext: 'new' }])
  })

  it('keeps the newest when one push holds a pin twice', async () => {
    await push(ANN, row(PIN, 2, 'new'), row(PIN, 1, 'old'))
    expect(await pins(ANN)).toMatchObject([{ ciphertext: 'new' }])
  })

  it('rejects an oversized row but stores the rest', async () => {
    await push(ANN, row(PIN, 1, 'before'))
    const tooLarge = 'x'.repeat(262_145)
    expect(await push(ANN, row(PIN, 2, tooLarge), row(OTHER, 1))).toEqual({
      rejected: [PIN],
      full: false,
    })
    expect(await pins(ANN)).toMatchObject([
      { pin_id: PIN, ciphertext: 'before' },
      { pin_id: OTHER, ciphertext: 'data' },
    ])
  })

  it('stops new pins at the limit but still updates old ones', async () => {
    await push(ANN, row(PIN, 1))
    await database.exec(`
      insert into pins select '${ANN}', gen_random_uuid(), 1, n, 'iv', 'x'
        from generate_series(2, 10000) n;
      update vaults set rev = 10000 where user_id = '${ANN}';
    `)
    expect(await push(ANN, row(OTHER, 1), row(PIN, 2))).toEqual({
      rejected: [OTHER],
      full: true,
    })
    expect(await as(ANN, 'select rev from pins where pin_id = $1', [PIN])).toEqual([{ rev: 10001 }])
    expect(await push(BEN, row(OTHER, 1))).toEqual(STORED)
  })

  it('counts bytes, not characters', async () => {
    expect(await push(ANN, row(PIN, 1, '\u00e9'.repeat(200_000)))).toMatchObject({
      rejected: [PIN],
    })
  })

  it('stops at 50 MB but still takes rows that need no more room', async () => {
    const large = 'x'.repeat(262_144)
    await push(ANN, row(PIN, 1, large))
    await database.exec(`
      insert into pins select '${ANN}', gen_random_uuid(), 1, n, 'iv', repeat('x', 262144)
        from generate_series(2, 200) n;
      update vaults set rev = 200 where user_id = '${ANN}';
    `)
    expect(await push(ANN, row(OTHER, 1))).toEqual({ rejected: [OTHER], full: true })
    expect(await push(ANN, row(PIN, 2, large))).toEqual(STORED)
    // A deletion frees the room that the next row in the same push needs.
    expect(await push(ANN, row(PIN, 3), row(OTHER, 1))).toEqual(STORED)
    expect(await push(BEN, row(PIN, 1, large))).toEqual(STORED)
  })

  it('refuses malformed input, too many rows, no vault and no user', async () => {
    const call = (json: string | null) => as(ANN, 'select push_pins($1)', [json])
    await expect(call('{}')).rejects.toMatchObject({ code: '22023' })
    await expect(call(null)).rejects.toMatchObject({ code: '22023' })
    await expect(push(ANN, ...Array(101).fill(row(PIN, 1)))).rejects.toMatchObject({
      code: '22023',
    })
    await expect(push(ANN, row('https://example.com', 1))).rejects.toMatchObject({ code: '22P02' })
    await expect(push(ANN, { pin_id: PIN, updated_at: 1 })).rejects.toMatchObject({ code: '23502' })
    await expect(push(null, row(PIN, 1))).rejects.toMatchObject(DENIED)

    await database.query('delete from vaults where user_id = $1', [ANN])
    await expect(push(ANN, row(PIN, 1))).rejects.toMatchObject({ code: 'P0002' })
  })
})

describe('shares', () => {
  const share = (user: string | null, url = 'https://example.com/') =>
    as(user, 'insert into shares (id, title, summary, url) values ($1, $2, $3, $4)', [
      SHARE,
      'Title',
      'Summary',
      url,
    ])

  it('can be read by anyone who has the id, without the owner', async () => {
    await share(ANN)
    for (const user of [null, BEN]) {
      const [found] = await as(user, 'select * from get_share($1)', [SHARE])
      expect(found).toEqual({
        title: 'Title',
        summary: 'Summary',
        url: 'https://example.com/',
        created_at: expect.any(Date),
      })
    }
    expect(await as(null, 'select * from get_share($1)', [OTHER])).toEqual([])
    expect(await as(null, 'select * from get_share(null)')).toEqual([])
  })

  it('cannot be listed by others', async () => {
    await share(ANN)
    await expect(as(null, 'select id from shares')).rejects.toMatchObject(DENIED)
    expect(await as(BEN, 'select id from shares')).toEqual([])
    expect(await as(ANN, 'select id from shares')).toEqual([{ id: SHARE }])
  })

  it('can be deleted only by the owner and never edited', async () => {
    await share(ANN)
    await as(BEN, 'delete from shares')
    await expect(as(null, 'delete from shares')).rejects.toMatchObject(DENIED)
    await expect(as(ANN, `update shares set title = 'x'`)).rejects.toMatchObject(DENIED)
    expect(await as(null, 'select * from get_share($1)', [SHARE])).toHaveLength(1)
    await as(ANN, 'delete from shares where id = $1', [SHARE])
    expect(await as(null, 'select * from get_share($1)', [SHARE])).toEqual([])
  })

  it('stop at 100 for one user, also when sent together', async () => {
    const many = (n: number) =>
      `insert into shares (title, summary, url)
        select '', '', 'https://a.com' from generate_series(1, ${n})`
    await expect(as(ANN, many(101))).rejects.toMatchObject({ code: 'PIN01' })
    await as(ANN, many(100))
    await expect(share(ANN)).rejects.toMatchObject({ code: 'PIN01' })
    await share(BEN)
    await as(ANN, 'delete from shares where id = (select id from shares limit 1)')
    await as(ANN, many(1))
  })

  it('needs a signed-in user, their own name and a web address', async () => {
    await expect(share(null)).rejects.toMatchObject(DENIED)
    await expect(share(ANN, 'javascript:alert(1)')).rejects.toMatchObject({ code: '23514' })
    await expect(
      as(ANN, `insert into shares (user_id, title, summary, url) values ($1, '', '', 'http://a')`, [
        BEN,
      ]),
    ).rejects.toMatchObject(DENIED)
  })
})

describe('delete_me', () => {
  it('removes everything the caller stored and nothing else', async () => {
    for (const user of [ANN, BEN]) await push(user, row(PIN, 1))
    await as(ANN, `insert into shares (title, summary, url) values ('', '', 'https://a.com')`)
    await as(ANN, 'select delete_me()')

    const left = `select (select count(*) from pins) pins, (select count(*) from shares) shares,
      (select array_agg(user_id) from vaults) vaults, (select array_agg(id) from auth.users) users`
    expect((await database.query(left)).rows).toEqual([
      { pins: 1, shares: 0, vaults: [BEN], users: [BEN] },
    ])
    // The session outlives the user for a while. It must not be able to start again.
    await expect(createVault(ANN)).rejects.toMatchObject({ code: '23503' })
  })

  it('is not open to anonymous callers', async () => {
    await expect(as(null, 'select delete_me()')).rejects.toMatchObject(DENIED)
  })
})

it('turns on row level security everywhere and fixes the search path of definer functions', async () => {
  const open = await database.query(
    `select relname from pg_class where relnamespace = 'public'::regnamespace
      and relkind = 'r' and not relrowsecurity`,
  )
  expect(open.rows).toEqual([])
  const unsafe = await database.query(
    `select proname from pg_proc where pronamespace = 'public'::regnamespace
      and (not prosecdef or proconfig is distinct from array['search_path=""'])`,
  )
  expect(unsafe.rows).toEqual([])
})
