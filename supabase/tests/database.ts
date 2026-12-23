import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const MIGRATION = new URL('../migrations/20261223000000_sync.sql', import.meta.url)

/** The parts of a Supabase project that the migration relies on, with its loosest default grants. */
const SUPABASE = `
  create role anon;
  create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated;
`

export async function createDatabase(): Promise<PGlite> {
  const database = new PGlite()
  await database.exec(SUPABASE)
  await database.exec(await readFile(MIGRATION, 'utf8'))
  return database
}

/** Starting Postgres takes seconds, so tests share one and begin by emptying it. */
export async function resetUsers(database: PGlite, users: string[]): Promise<void> {
  await database.exec('delete from auth.users')
  await database.query('insert into auth.users select unnest($1::uuid[])', [users])
}

/** Runs one statement the way the Supabase API does: as the caller's role, with their user id. */
export function queryAs<Row>(
  database: PGlite,
  user: string | null,
  sql: string,
  params: unknown[] = [],
): Promise<Row[]> {
  return database.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ?? ''])
    await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`)
    return (await tx.query<Row>(sql, params)).rows
  })
}
