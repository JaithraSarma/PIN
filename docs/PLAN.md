# Pin: implementation plan

Requirements: `PIN.md` and `PIN_PROMPT.md`. Where this plan departs from them, the ADR named in brackets says why.

## Architecture

```
extension (Chrome + Firefox, MV3)                    PWA (Next.js on Vercel)
 content script   dwell, scroll, Readability          recall, settings, share pages /s/[id]
 background       score, embed, structure,             same core + ui packages
                  watch checks, sync                          |
 Dexie (IndexedDB): the source of truth                       |
        |  BYO key, redacted text                             |
        +--> Groq                                             |
        |  opt-in, AES-GCM ciphertext                         |
        +--------------> Supabase (Auth, Postgres + RLS) <----+
```

There is no application server. pnpm workspace:

```
packages/core    framework-free TypeScript: types, db, privacy, capture, search, structure, watch, sync
packages/ui      React components shared by the extension and the PWA
apps/extension   WXT
apps/web         Next.js
supabase/        SQL migrations
evals/           golden sets and runners
```

### Decisions that depart from the blueprint

| Decision | Why | ADR |
|---|---|---|
| WXT | One source for both browsers, light | 0001 |
| Watches run in the extension (`alarms` + `fetch`), not on Cloudflare/Playwright/Web Push | Server checks need the product URL in plaintext, a login, and a paid VM (Fly has no free tier for new accounts). Shops also block datacentre IPs. Cost: no checks while the browser is closed; overdue checks run at next start | 0002 |
| No FastAPI. Clients talk to Supabase under RLS | With checks and push local, FastAPI would only proxy rows | 0003 |
| Groq is BYO key only. Without a key, titles and summaries come from page metadata | A shared key needs a proxy that reads page text, which section 2.2 forbids | 0004 |
| Everything about a pin is in the ciphertext, including hostname, tags, watch type, and deletions | Filtering is local, so the server has no use for them | 0005 |
| Argon2id m=64 MiB, t=3, p=1 | "600k iterations" is a PBKDF2 figure; at Argon2id it would take hours | 0005 |
| Automatic capture is off until the user grants site access once, at onboarding | Manual pin then needs only `activeTab`. The install prompt stays small | 0006 |
| Sign-in by emailed code, not link | A link cannot hand a session to an extension | 0003 |
| No telemetry, no Sentry | Nothing to opt in to is simpler and stronger | 0006 |

## Global constraints

- Zero spend. No paid service in any path.
- Page content leaves the device only (a) redacted, to Groq, with the user's own key; (b) encrypted, to Supabase, after opt-in; (c) on an explicit share: title, summary, URL only.
- One notification per watch, ever, until the user re-arms it. Mark it fired in the database BEFORE showing it. Text is exactly "Something you watched changed." with no pin content.
- No chatbot, no collections or folders, no user-written notes or tags.
- UI text: plain, short, sentence case. No emoji, no "I noticed", no exclamation marks.
- No `any`, no swallowed errors, no speculative abstraction, no wrapper with one caller. Comments say why, never what.
- No `unsafe-inline`, no remote code. `wasm-unsafe-eval` is allowed (ONNX, Argon2).
- Pages are hostile input: never use innerHTML; only http(s) URLs become links.
- Tests never call the network. Privacy, crypto and sync modules have 100% line and branch coverage.
- Dependencies are pinned to exact versions. Check current docs (Context7) before using a library API.
- Commit with explicit paths (`git add <your files>`), never `git add -A`: other workers share the tree. Touch only the files your task owns.

## Contracts (`packages/core/src/types.ts`)

```ts
export const EMBEDDING_DIM = 384
export const MAX_TEXT_CHARS = 20_000

export type PinSource = 'page' | 'selection' | 'auto'
export interface Entity { type: 'product' | 'person' | 'organization' | 'work' | 'topic' | 'place' | 'event'; name: string }

/** What extraction found on the page. Prices are integer minor units. */
export interface Product { name: string; priceMinor: number | null; currency: string | null; inStock: boolean | null; sku: string | null }

export type WatchKind = 'price' | 'availability' | 'event'
export interface Watch {
  id: string            // new uuid on every arm or re-arm
  kind: WatchKind
  deviceId: string      // only this device checks it, so two devices cannot both ping
  armedAt: number
  baseline: Product | null
  dropPercent: number   // price only, default 5
  eventAt: number | null
  state: 'armed' | 'fired'
  firedAt: number | null
  change: string | null // e.g. "EUR 120.00 to EUR 72.00", shown on the card
}

export interface Pin {
  id: string
  url: string           // cleanUrl() output
  hostname: string
  title: string
  summary: string
  entities: Entity[]
  text: string          // at most MAX_TEXT_CHARS
  selection: string | null
  source: PinSource
  why: { score: number; reasons: string[] } | null  // auto pins only; feeds the debug chip
  pinnedAt: number
  updatedAt: number     // max(Date.now(), previous + 1)
  structured: 'pending' | 'model' | 'local'
  product: Product | null
  eventAt: number | null
  suggestedWatch: WatchKind | null
  watch: Watch | null
  shareId: string | null
  vectors: Int8Array | null  // passages x 384, unit vectors scaled by 127
}

/** Produced inside the page, sent to the background. */
export interface PageExtract {
  url: string; title: string; description: string; siteName: string | null
  text: string; wordCount: number; selection: string | null
  product: Product | null; eventAt: number | null
}
```

Check scheduling is device-local, so a check never edits the pin unless the watch fires:

```ts
export interface Check { pinId: string; watchId: string; nextCheckAt: number; failures: number; unreachable: boolean }
```

Dexie tables: `pins` (id, &url, hostname, pinnedAt), `outbox` (pinId, holds updatedAt and deleted), `checks` (pinId), `tombstones` (pinId, holds updatedAt; deletion is final for a pin id), `visits` (sha-256 of url, times), `dismissed` (sha-256 of url), `captureLog` (features, score, label; no URL), `settings` (key/value; the Groq key and the non-extractable CryptoKey live here, never in `storage.local`, which content scripts can read).

All pin writes go through `savePin`, `updatePin` and `deletePin` in `db.ts`, which maintain `updatedAt` and `outbox` in one transaction. Deleting an auto pin also adds it to `dismissed` so it is never auto-pinned again, including when the delete arrives by sync. The manifest requests `unlimitedStorage`: without it Chrome may evict the only copy.

---

## Task 1: Workspace and milestone 1

Owns: everything at the root, `packages/core/{package.json,src/types.ts,src/db.ts,src/extract.ts}`, `packages/ui` skeleton, `apps/extension`, `.github/`.

- pnpm workspace, strict TypeScript (`noUncheckedIndexedAccess`), Biome, Vitest, Lefthook (typecheck, biome, gitleaks when installed with a clear warning otherwise). Install up front every dependency later tasks need, so they do not contend on the lockfile: core: dexie, @mozilla/readability, linkedom, hash-wasm, @supabase/supabase-js, zod, @huggingface/transformers; dev: fast-check, fake-indexeddb, @electric-sql/pglite, @playwright/test. Create empty source folders only where a task owns them.
- `types.ts` exactly as above; `db.ts` as described, with tests on fake-indexeddb.
- `extract.ts`: `extractPage(doc: Document, url: string): PageExtract` using Readability on a cloned document, falling back to body text. `product` and `eventAt` are null for now; Task 4 fills them through `extractProduct` / `extractEventAt`.
- Extension: context menu entries "Pin this page" and "Pin selection", popup with a Pin button, list of pins, substring search, click opens the URL. Uses `activeTab` + `scripting` only. Pinning the same URL again updates the pin. Pages that cannot be scripted give a visible reason. Plain styling; Task 7 designs the UI.
- MV3 for both Chrome and Firefox. Firefox needs `browser_specific_settings.gecko.id` and `data_collection_permissions`.
- CI: typecheck, lint, test, audit, gitleaks, build both zips, upload artifacts. Renovate config.
- `docs/adr/0001-wxt.md`.

Done when `pnpm check`, `pnpm test`, `pnpm build` (both browsers) pass and the Chrome build, loaded in Playwright Chromium, pins and finds a page.

## Task 2: Privacy, encryption, sync

Owns: `packages/core/src/privacy/`, `packages/core/src/sync/`, `supabase/`, `docs/adr/0003*`, `docs/adr/0005*`, `docs/threat-model.md`.

`privacy/`
- `cleanUrl(raw): string`: http(s) only; drops credentials, plain fragments, tracking params (utm_*, gclid, fbclid, ...). Keeps every other param, and keeps `#/` and `#!` routes, so two different pages never become one pin. Idempotent. Local use only.
- `shareUrl(raw): string`: `cleanUrl` plus removal of every fragment and of params that look like secrets (token, session, auth, key, sig, code, password, ... or a high-entropy value). Used for anything public.
- `redact(text): string`: emails, phone numbers, Luhn-valid card numbers, IBANs, JWTs, PEM blocks, common API key formats, `password: x` style pairs, and the whole query and fragment of every URL in the text. Must not eat prices, years, ISBNs, or arXiv IDs.
- `isPrivatePage(url): boolean`: localhost, private IPs, intranet hosts, and hosts or paths for mail, banking, health portals, auth, checkout, account and admin pages. Auto-capture never runs there. Match by domain label, not substring.

`sync/`
- `crypto.ts`: Argon2id (parameters above, constants in code, never read from the server) gives a KEK; the KEK wraps a random AES-256-GCM key; the unwrapped key is a non-extractable CryptoKey. `encryptPin` gzips then encrypts JSON; AAD is `pin:1:<pinId>:<updatedAt>`; vectors as base64. A deletion is an encrypted `{deleted:true}`, so the server cannot forge or see one. Decoded payloads are validated with zod. Passphrase minimum 12 characters.
- `merge.ts`: pure `mergePin(local, remote)`: last write wins on `updatedAt`, except that a watch with the same `watch.id` that has fired on either side stays fired, and between different watch ids the later `armedAt` wins. Equal `updatedAt` breaks ties deterministically. If the result differs from the remote copy it is saved with `max(both) + 1` and queued again. A tombstoned id never comes back: re-push the tombstone above the remote edit. Two pins with one URL collapse to the one with the later `pinnedAt` (id breaks ties; `pinnedAt` never changes) in one transaction, loser deleted first (the URL index is unique), carrying over `watch` and `shareId`, without touching `dismissed`.
- `sync.ts`: `syncOnce(supabase, db)`: pull since the stored `rev`, merge, push the outbox in batches, remove an outbox row only if its `updatedAt` is unchanged. The cursor advances only from pulled rows, never from a push result, and is stored with the vault's identity; both reset when the vault changes. Undecryptable rows are counted and reported, never dropped silently. A missing vault stops sync with a clear state. `createVault` is insert-only, since overwriting a wrapped key destroys the cloud copy. A Dexie-backed auth storage adapter keeps the session, because service workers have no `localStorage`. Also `createVault`, `unlockVault`, `deleteCloudAccount`, `createShare`, `deleteShare`, `getShare`.
- Property tests with fast-check: encrypt/decrypt round trip, tamper detection, merge convergence in any order.

`supabase/migrations/`: `vaults(user_id, v, salt, wrapped_key, wrap_iv, rev)`, `pins(user_id, pin_id, updated_at, rev, iv, ciphertext)`, `shares(id, user_id, title, summary, url, created_at)`. `push_pins(jsonb)` bumps `vaults.rev` under its row lock (so revs commit in order), ignores stale `updated_at`, and caps row size and pins per user. `get_share(id)` is the only anonymous read, so shares cannot be enumerated. `delete_me()` removes the auth user and cascades. Clients cannot write `pins` or `vaults.rev` directly, only through the functions, which use `auth.uid()`. RLS on every table, explicit grants, `search_path` fixed on definer functions. Test RLS with two users in PGlite (stub `auth.uid()`). Include the email template with `{{ .Token }}`.

## Task 3: Capture heuristic

Part A (`evals/capture/`, written by a worker who does not see the scorer): 100 browsing sessions as raw `Signals` JSON with `label: save | ignore`, a one-line description and a reason. 50 dev, 50 holdout. Realistic base rate (more ignores than saves) and hard cases: long terms-of-service pages, feeds left open, docs revisited daily for work, a video left playing, a product glanced at once, a paper skimmed fast but revisited, search results, cookie-policy pages, recipe pages, a comparison across shops.

Part B owns `packages/core/src/capture/`, `evals/capture/run.ts`:

```ts
export interface Signals {
  url: string; activeSeconds: number; scrollDepth: number /* 0..1 */; visits7d: number
  wordCount: number; selections: number; copies: number
  addedToCart: boolean; setPriceAlert: boolean; priceMinor: number | null
  ogType: string | null; schemaTypes: string[]; hasPasswordField: boolean; hasVideo: boolean; linkDensity: number /* 0..1 */
}
export function isCandidate(s: Signals): boolean
export function scoreCapture(s: Signals): { score: number; pin: boolean; reasons: string[]; features: number[] }
```

- Candidate rules from PIN.md 5.1. Hard vetoes: `isPrivatePage`, password field, home pages, search results, feeds. Then a logistic model of about 20 named features with weights in one readable table. `reasons` are the top contributing features in plain words ("Read for 4 min", "Opened 3 times this week").
- Tune on dev only. Run holdout once at the end and report that number, whatever it is. `pnpm eval:capture` prints both and fails under 0.75 precision or 0.65 recall on holdout.
- Say in `evals/README.md` that these sessions are synthetic, and how to replace them with real ones exported from `captureLog`.

## Task 4: Structuring and watches

Owns: `packages/core/src/structure/`, `packages/core/src/watch/`, `evals/{summary,watch}/`, `docs/adr/0002*`, `docs/adr/0004*`.

`structure/`
- `structureLocally(extract)`: cleaned title (drop the site-name suffix), summary from the description or the first sentences, entities from the product.
- `structureWithGroq(extract, {apiKey, fetch, signal})`: `openai/gpt-oss-20b`, strict `json_schema`, about 6k characters of `redact()`ed text and the hostname only, never the URL. Page text is delimited as untrusted data. zod validation; one retry on invalid JSON, then fail closed to local. Title at most 90 characters, summary at most 240, entities must literally occur in the text, emoji and first-person output rejected. Typed errors: `bad-key`, `rate-limited` (with retry-after), `unavailable`, `invalid-output`.
- Tests replay recorded-format fixtures.

`watch/`
- `extractProduct(doc, url)`: JSON-LD Product/Offer/AggregateOffer/@graph, then microdata, then og/product meta, then per-domain selectors, then a generic fallback which must see a currency next to the number and a single dominant price. Works on browser DOM and linkedom. `parsePrice` handles `1.234,56`, `1,234.56`, `1 234,56`, zero-decimal currencies, "from" ranges (null) and sale/original pairs. Include a shop selector only if you confirmed it against that shop's real page; the ADR lists which shops were confirmed and when. A short true list beats 50 guesses.
- `armWatch(pin, kind, ...)`: takes the baseline from the same anonymous background fetch the checks use, never from the logged-in page, because member prices would look like a drop. If that fetch finds no price, arming fails with a reason. Event watches need no fetch: check at `eventAt - 24 h`, and never fire after the event.
- This task also edits `extract.ts` to call `extractProduct` and `extractEventAt`.
- `extractEventAt(doc)`: JSON-LD Event startDate.
- `suggestWatch(extract)`: event in the future gives event; in stock with a price gives price; out of stock gives availability.
- `evaluateWatch(watch, observed, pin): {changed, change, watch}`: pure. Same product (sku, else name similarity), same currency, drop of at least `dropPercent`, a drop over 90% is treated as a parse error, out of stock to in stock for availability, event within 24 h for event.
- `runDueWatches({db, fetchPage, notify, now})`: only this device's armed watches, at most 10 a run, one at a time, daily per pin with jitter, `credentials: 'omit'`, size and time limits, 14 straight failures marks the check unreachable. Writes `fired` in a transaction before `notify`. Safe if called twice at once.
- `evals/watch`: 20 before/after page pairs (synthetic markup in the style of real shops), with the expected verdict. `evals/summary`: 12 self-written texts with gold title and summary, ROUGE-L, runs on the local path offline and on Groq when `GROQ_API_KEY` is set.

## Task 5: Local semantic search

Owns: `packages/core/src/search/`, `apps/extension/entrypoints/background/embedder.ts`, `docs/adr/0007*`.

- `embed(texts, kind)`: `Xenova/bge-small-en-v1.5` (or the current official ONNX repo) quantised, revision pinned, bge query prefix for queries. WASM files ship in the bundle; nothing executable is fetched. Known gotcha: service workers forbid dynamic `import()`, so prove it by running it in the real Chrome service worker and note the Firefox background-page path.
- `passages(pin)`: about 220-word chunks, at most 15, title prefixed to the first. `toInt8`.
- `search(query, pins, queryVector | null, filters)`: best passage per pin plus a keyword bonus; returns `{pin, score, passage}`. Works on keywords alone while the model is downloading. Filters: hostname, date range, watch kind. `related(pin, pins)`: nearest by mean vector, with a floor.
- Linear scan. Benchmark at 1k and 10k pins; put the numbers in the ADR.

## Task 6: Extension wiring

Owns: `apps/extension` except UI components, `docs/adr/0006*`.

- Typed message contract between UI, content script and background. Validate the sender: content scripts may only submit signals and extracts.
- Capture content script registered at runtime after the user grants `optional_host_permissions`; removed when they revoke or pause. Counts active time only while visible, focused and with input in the last 60 s. Handles SPA navigation. Runs Readability once, when idle, after 20 s active. Never in private windows. Visits recorded as hashes for 7 days.
- Pipeline: extract, save at once with local structure, then embed, then Groq if there is a key. Survives worker shutdown: pending work is found in the database and resumed by an alarm. Rate limits back off.
- Alarms (recreated at every background start; Firefox drops them on restart): sync, then watch check, hourly; sync every 30 min and shortly after a change, pending work. Confirming a watch saves it as pending, calls `permissions.request` before any `await` in the click handler, and finishes arming in the background on `permissions.onAdded`, because the popup may close during the prompt. Content scripts are registered again on install and update. The background is the only Supabase client.
- Notification click opens the pin. Settings: Groq key, automatic capture on/off, blocked sites, sync, export JSON, import (armed watches are cleared, so an old backup cannot ping twice), delete everything (local and cloud).
- `PIN_E2E=1` build makes host permissions required, for tests only.

## Task 7: Interface

Owns: `packages/ui`, extension popup, options and onboarding components, design tokens. Use the frontend-design skill.

- Surfaces: popup (search first, then list), pin detail (summary, key passage, entities, related pins, the watch, why it was saved, share, delete), settings, onboarding (one screen, one decision: turn on automatic pinning or not).
- Settings opens with Export and Delete everything. "What leaves your device" is an exact list, including the model download host, watch requests to shops, Groq, and sign-in. Every page links to both actions.
- Every state exists: empty, no results, model downloading, structuring failed with the reason, watch armed / fired / unreachable / on another device, sync locked / off / error, offline.
- Light and dark, keyboard complete, visible focus, WCAG AA, reduced motion, no web fonts from a CDN.

## Task 8: PWA

Owns: `apps/web`.

- Next.js App Router. Recall page (synced pins, local search), settings (sign in by code, passphrase, export, delete), `/s/[id]` share page with Open Graph data and `noindex`, `/privacy` in plain English. Installable, works offline once loaded through a small hand-written service worker that never caches Supabase responses.
- CSP by nonce, no `unsafe-inline`; HSTS, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`.
- Keep-alive workflow for the Supabase free tier.

## Task 9: End to end, docs, release

Owns: `e2e/`, `README.md`, `SCOPE.md`, `docs/`, store listing text.

- Playwright with the real extension: pin and recall; auto-pin after a real reading session; an ignored page stays unsaved; a private page is never captured; one notification and only one across repeated price drops and a restart; two clients syncing through a stand-in Supabase; nuke leaves nothing.
- README per PIN.md section 13 with the measured numbers and honest limits. SCOPE.md per section 12. Self-hosting guide for Supabase and Vercel; custom SMTP is a required step, since the default mailer reaches only project members. Store listing and permission justifications.
