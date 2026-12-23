# 0003: Clients talk to Supabase directly

Status: accepted, 2026-12-23

## Context

The blueprint put a FastAPI service between the clients and the database. Watches and notifications now run in the extension (0002), so that service would only copy encrypted rows. It would also need a host, and could see every request.

## Decision

There is no application server. The extension and the PWA call Supabase Auth and Postgres with the public key. The rules live in `supabase/migrations/`:

- Row level security on every table. A user reads only their own rows.
- Pins are written only through `push_pins`. It gives each row a `rev` under a lock on the vault row, so revs become visible in order and a reader cannot skip one. It ignores rows that are not newer, so a push can be repeated.
- A row may hold 256 KB of ciphertext, and an account 10,000 pins (deleted ones included), 50 MB and 100 shares. `push_pins` stores what fits, and returns the ids it refused and whether the account is full. One bad row cannot block the others. The limits are counted under a lock, so parallel requests cannot pass them.
- A vault can be created but not changed or deleted by the client. Replacing its wrapped key would destroy the cloud copy.
- Shares are read through `get_share(id)`. Without the random id there is nothing to list.

Sign-in is by a six-digit code sent by email. A link would open in a browser tab, which cannot hand its session to an extension. The session is kept in IndexedDB, because service workers have no `localStorage`.

## Consequences

- A mistake in a policy is a leak, so the migration is tested in PGlite with two users and an anonymous caller. PGlite has one connection, so it cannot test the locks. They were checked once by hand, with parallel clients on Postgres in Docker.
- On a hosted project, `supabase/templates/code.html` must be pasted into both the "Confirm sign up" and "Magic link" templates. The default emails contain a link and no code. New free projects can change these templates only after they have set up their own SMTP server.
- The limits are per account. The free database holds 500 MB, so ten full accounts fill it.
