# 0008: The web app

Status: accepted, 2026-12-23

## Context

The web app shows synced pins on a phone or another computer, and serves public pages to strangers. It should open offline, and run no script that it did not send itself. A nonce in the content security policy means that every page is made per request, which seems to rule out keeping pages for offline use.

## Decision

**Offline and nonces.** The service worker (`apps/web/public/sw.js`, by hand) keeps each page together with its headers, so the nonce in the kept HTML still matches the kept policy. With a connection the page comes from the server, with a new nonce. An old nonce is used only offline, and the pages contain nothing a user wrote, so there is nothing it could let in. Public pages and everything from Supabase are never kept. A visitor of a public page does not get the service worker.

**Settings at start, not at build.** `SUPABASE_URL` and `SUPABASE_ANON_KEY` are read by the server and handed to the page. One build works with or without them, and the tests run both.

**Missing public pages** are answered in `proxy.ts`. When a page calls `notFound()` itself, Next.js sends an empty document that needs a script to show the message. The price is that a page that exists is read twice.

**Shared code.** Sign-in, sync, sharing and deletion live in `packages/core/src/cloud`, and the extension and the web app both use them. Consent, alarms and everything else from `browser.*` stay in the extension.

**Tests** run against the real migration in PGlite, behind a small HTTP server (`apps/web/e2e/supabase.ts`). The browser cannot reach any other host.

## Consequences

- No page can be served from a CDN cache. Each visit costs one small server call.
- `connect-src` allows `*.hf.co`, because Hugging Face sends large files from there.
- The web app does not pin pages or check watches. Pins without vectors are found by keywords only.
- Real email delivery, a real Supabase project and iOS Safari have not been tried.
