# Pin — Build Blueprint

> Blueprint, not spec. Use judgment. Non-negotiables in §2 and §7 are hard. Everything else is guidance — if you deviate, write an ADR and keep moving. Don't ask permission for things a senior engineer would just do.

---

## 1. What Pin is

An agentic memory for your browser. Not a bookmark manager, not a read-later queue, not a screen recorder.

Pin notices what you've been meaning to remember across your tabs — a product you kept comparing, a research paper you half-read, a jacket you tracked, a flight price you watched — and brings it back when it matters. Two shapes of output:

1. **Recall.** "What was that thing about transformer MoE routing I was reading last month?" → the paper, the key paragraph, the related things you looked at.
2. **Proactive surface.** "The jacket you were comparing last Tuesday is 40% off right now." Not daily digests. Not notification spam. One ping when something changed.

Browser extension (Chrome + Firefox) is the primary surface. A PWA on `pin.<domain>` is the cross-device recall + settings UX.

### The wedge

- **Rewind.ai** captures everything on your screen — needs a Mac, paid, privacy nightmare, no sharing.
- **Mem / Reflect** are note apps that added AI — you still have to write the note.
- **Browser history search** is a dumb substring match with no understanding.

Pin: **browser-only, agentic, free, privacy-local-first, shareable.** Narrower than Rewind, smarter than history, agentic unlike Mem. Zero spend means the free tier is the product, not a trial.

---

## 2. Non-negotiables

1. **Zero spend.** Free tiers only. No paid LLM.
2. **Local-first.** Pin content lives in the browser (IndexedDB) by default. Cloud sync is opt-in, per-device, E2EE. Server never sees plaintext page content.
3. **Capture heuristic is sacred.** Pin saves things you'd want to remember, not everything you looked at. If the heuristic saves garbage, the product is garbage. §5.1.
4. **Proactive surfacing is rare and earned.** One ping per pin maximum, only when something materially changed. Spam kills trust.
5. **No login before first pin.** You install, you pin something, you search it. Account comes later, only if you want sync.
6. **No AI-slop output.** No "I noticed you were browsing…", no emoji garnish, no excuse paragraphs. The model writes a crisp title, a two-line summary, and extracted entities. That's it.
7. **No chatbot.** Pin answers questions as cards and links, not conversations.
8. **Export + nuke in one click.** Every page, settings top-level.

---

## 3. Architecture

```
Browser (Chrome/Firefox extension — MV3)
├── content script (capture signals, text extraction, DOM observer)
├── service worker (scoring, embedding, storage, scheduled checks)
└── local IndexedDB (pins, embeddings, index)
                │
                │ (opt-in, E2EE)
                ▼
PWA on Vercel (Next.js) ── Supabase Auth ── FastAPI (Fly.io / Render free)
                                                   │
                                                   ▼
                                    Supabase Postgres + pgvector
                                    (encrypted blobs + metadata only)
                                                   │
                                                   ▼
                                    Scheduled worker (Cloudflare Cron)
                                    → runs price/availability/change checks
                                    → notifies via browser push, not email
```

**Key shape decisions:**

- **Embeddings run in the service worker** using `transformers.js` + a small open model (`all-MiniLM-L6-v2` or `bge-small`, both 384-dim, ~25MB download, WASM/WebGPU). Local inference, zero quota cost, zero data egress for the index.
- **The LLM is used for structuring, not chatting.** Groq call takes (page text, snippets, user signals) → emits a strict JSON (title, summary, entities, suggested_watch). Never streams prose to the UI.
- **Server is thin.** FastAPI does: auth, encrypted blob sync, push notifications, scheduled change-check jobs (price/availability). It does NOT see decrypted content.
- **Scheduled checks are the agent.** The "watch this thing" loop is the one place Pin acts without being asked. Budget it hard.

---

## 4. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Extension | TypeScript + Vite + WXT (or Plasmo) | MV3 cross-browser, fast HMR. WXT is lighter than Plasmo. |
| Extension UI | React + Tailwind | Shared with PWA |
| Local DB | IndexedDB via Dexie | Battle-tested, reactive queries |
| Local embeddings | transformers.js + `bge-small-en-v1.5` (384-dim) | Runs in SW, no quota, no egress |
| Local vector search | HNSW via `hnswlib-wasm` or linear scan up to 10k pins | Linear is fine until it isn't; measure before optimising |
| LLM (structuring) | Groq free (`openai/gpt-oss-120b` for rare deep tasks, `gpt-oss-20b` for per-pin summarisation) | **Check Groq console for current model IDs; they churn.** |
| PWA | Next.js 15 (App Router) on Vercel | J's stack; free tier plenty |
| Backend | FastAPI on Fly.io or Render free | J's strength |
| DB | Supabase Postgres (metadata + E2EE blobs only) | 500MB is plenty when content is encrypted blobs you only fetch to sync |
| Scheduled checks | Cloudflare Workers Cron (free) → FastAPI endpoint | Cron + fetch is enough; no queue system |
| Push | Web Push via `web-push` library, VAPID keys | Free, no FCM dependency |
| Auth | Supabase Auth, magic link only | No password surface, no OTP cost |
| Price fetching | Server-side scrape w/ Playwright on Fly machines (spin up on demand) | Many sites block client-side fetches |
| CI | GitHub Actions | Public repo |
| Observability | Sentry free | Errors only |
| Extension distribution | Chrome Web Store + Firefox AMO | Free (CWS has one-time $5 fee — the single exception; mention in SCOPE) |

Swap anything above for something better when you get there. Document the swap.

---

## 5. The hard parts

### 5.1 Capture heuristic (the thing most AI-memory apps get wrong)

Pin captures when at least one of these is true, scored:

- **Dwell + scroll depth.** >90s active on page AND scrolled past 60% → candidate.
- **Return visit.** Same URL opened 3+ times in 7 days → candidate.
- **Explicit signal.** Text selection, right-click Pin, extension icon click → immediate.
- **Form fingerprint.** Added to cart, filled a search form with "price alert", viewed a product page with price ≥ $N → candidate.
- **Reader-mode trigger.** Mozilla Readability extracts >1500 words of main content → candidate.

Candidates get a lightweight local classifier pass (small logistic model, 20ish features) → score. Above threshold → pin. Below → discard silently.

**The anti-pattern to avoid:** "save everything then let me search." That's Rewind, it needs paid infra and burns user trust. Pin saves ~5–20 things per active day, not 500.

Ship a "why did you save this?" debug chip on every pin for the first month. Tune the heuristic from real misses, not from vibes.

### 5.2 The agent loop — proactive surfacing

The only place Pin acts without being asked. Scope it:

- A pin can have zero or one **watch**: price drop, availability change, new version, author's new post, event date approaching.
- The watch type is suggested by the LLM at pin-time (`suggested_watch` in the JSON), user confirms with one tap.
- Watches run on Cloudflare Cron, at most daily per pin, rate-limited globally.
- A ping fires only when the watched thing changed meaningfully (configurable per watch type).
- Hard cap: **one notification per pin, ever, unless the user re-arms it.** No rolling reminders.

This is the "one honest ping" promise. Violate it once and people uninstall.

### 5.3 E2EE that still searches

The real tradeoff. You can't do server-side semantic search over encrypted content without one of: homomorphic encryption (too slow), client-side search (slow bootstrap), or trusted enclaves (not on free tier).

**Pin's answer:** search stays local. The server stores encrypted blobs keyed by pin_id and syncs them between devices. On a new device, Pin downloads blobs, decrypts them locally, rebuilds the HNSW index. Slow first boot (~30s for 1000 pins), fast forever after.

Entity-level metadata (hostname, pin date, watch_type, tags) stays plaintext on the server because that's what powers cross-device filtering and change-check routing. Users see exactly this list in Settings → "What leaves your device."

Document the threat model honestly. Don't claim "zero knowledge" — hostname is not zero knowledge.

### 5.4 Entity extraction for watches

Price watches are the first killer use case. Hard parts:

- Finding the price element on an arbitrary e-commerce page without a known template.
- Handling currency, locale, "from $X" ranges, "sale" states.
- Detecting the product is still the same product (SKU, canonical URL, title hash).
- Headless fetch when the page is JS-heavy — Playwright on Fly machines, spun up on cron trigger, torn down after.

v1 ships with price-watch for the top 50 e-commerce domains (template-based) + a generic fallback. LLM fills slots from the page text; a validator confirms the number looks like a price in context.

### 5.5 Evals (yes, this one too)

Smaller than Sherlog's harness but real:

- **Capture precision/recall.** Golden set of 100 browsing sessions hand-labelled with "should save" / "should ignore." Target: >0.75 precision, >0.65 recall. Below precision, the extension is noise.
- **Summary quality.** 50 hand-labelled pins with gold-standard title + 2-line summary. BLEU/ROUGE as sanity checks, human eval as truth.
- **Watch accuracy.** 20 real product pages with known price changes over time. Did the watcher correctly detect change vs false alarm?
- CI runs the capture eval on PR, summary and watch evals nightly.

Don't launch without numbers. "It feels good" is not a launch criterion.

---

## 6. Security + privacy

The product IS privacy. Mess this up and nothing else matters.

- **Content stays local.** State this in the extension description and the PWA footer.
- **E2EE keys derived from passphrase** (Argon2id, 600k iterations). Server never sees it. Lose the passphrase, lose the cloud copy — document this, don't offer "recovery" that undermines the model.
- **Nothing sent to Groq includes URLs with PII tokens** (session IDs in query strings, auth params). Strip at the boundary.
- **Secret redaction** on page content before LLM call — same pattern as Sherlog, one `redact()` function at the boundary.
- **Permissions as narrow as possible.** `activeTab` not `<all_urls>` where feasible. Explain each permission in the store listing.
- **No telemetry by default.** Opt-in anonymous usage ping (pin count bucket, crashes). No URLs, no content, no identifiers.
- **CSP strict.** No `unsafe-inline`, no remote script loading.
- **Supply chain:** pin deps, `npm audit` in CI, Renovate, sign extension with publisher key.
- **Push notifications never contain pin content** — just "something you watched changed" + pin_id. Content fetched after click.
- Store listing privacy policy written in plain English, not legalese boilerplate.

Chrome Web Store reviewers check these; Firefox AMO reviewers check them harder. Get it right the first time to avoid review limbo.

---

## 7. Free-tier reality

| Resource | Limit | Where it bites |
|---|---|---|
| Groq free | ~30 RPM, 1k RPD, 8k TPM, 200k TPD per org | One summarisation = ~2k tokens. Budget: ~100 pins/day across all users from one key. **BYO key** must work from day one. |
| Cloudflare Workers | 100k req/day, cron every minute | Enough for thousands of watches at daily cadence |
| CF Workers AI | 10k neurons/day | Backup for when transformers.js fails on an old device |
| Supabase | 500MB DB, 1GB storage, 7d pause | Encrypted blobs: ~10KB/pin. 500MB = 50k pins across all users. Keep-alive cron. |
| Fly.io free | 3 shared vCPU VMs, 256MB each | FastAPI + on-demand Playwright. Scale Playwright to zero between cron ticks. |
| Vercel | 100GB bandwidth | PWA is static-mostly; fine. |
| Chrome Web Store | $5 one-time dev fee | The one exception to zero-spend. Note in SCOPE.md. |
| Firefox AMO | Free | Submit same build |

Groq quota is the pinch point once you have users. BYO-key path is architectural, not an afterthought.

---

## 8. Milestones

Ship each as a tagged release. Public repo from commit #1.

- **M1 — Skeleton.** Extension builds for Chrome + Firefox. Right-click "Pin this page." Local IndexedDB. Search by substring. No LLM yet. Install on your own browser, use for a week.
- **M2 — Local embeddings.** transformers.js in the service worker, bge-small, semantic search works offline. Benchmark search latency.
- **M3 — Capture heuristic v1.** Dwell + return + readability signals. Score + threshold. Debug chip on every pin.
- **M4 — LLM structuring.** Groq integration, strict JSON output, title + summary + entities. BYO-key path works. Eval golden set exists.
- **M5 — PWA + sync.** Next.js app, Supabase Auth, E2EE blob sync, cross-device recall.
- **M6 — Watches.** Price-watch for top 50 domains + generic fallback. Cloudflare Cron. Web Push. Hard cap enforced.
- **M7 — Share pages.** Public URL per pin (opt-in), lightweight page, Open Graph metadata. This is your viral loop.
- **M8 — Launch.** Chrome Web Store, Firefox AMO, Product Hunt, HN Show, r/chrome_extensions, r/privacy.

Don't launch publicly until the capture heuristic eval is >0.75 precision and you have 100 pins of your own real usage.

---

## 9. Testing

- Extension unit tests: capture scoring, redaction, dedup, entity validators.
- Integration: Playwright drives a real browser with the extension loaded, runs 20 captured sessions, asserts pin outcomes.
- LLM output: schema validation on every response, structured retry on malformed JSON (max 1 retry), fail closed.
- Eval harness as in §5.5.
- E2EE: property tests on encrypt/decrypt roundtrip + sync conflicts.
- No test should require a live Groq call. Record/replay fixture mode.

---

## 10. What NOT to build

- A chatbot interface. Pin answers with cards.
- A notes app. Users don't write; Pin writes for them.
- Full-text screen capture. That's Rewind. Needs paid infra and burns the privacy wedge.
- Collections / folders / tags galore. One flat list + search + filters by hostname/date/watch_type. Tags come from entities, not user input.
- Social features beyond share-a-pin. No following, no feeds.
- Mobile app. PWA covers mobile. Native mobile isn't on the roadmap.
- OCR / image understanding. Text-only in v1. Document this in SCOPE.md.
- Any integration that needs an inbound OAuth from a third party. Too much surface, not the wedge.

---

## 11. The usual anti-patterns

- Framework-chase: no LangChain, no Mastra, no "agent framework." A Groq call + a JSON validator + a cron trigger is the agent.
- Speculative `BaseEmbedder` abstraction for one embedder.
- Premature microservices. One FastAPI image. Cloudflare Worker is a separate deployable because it has to be.
- `try/except Exception: pass` anywhere. Fail loud in dev, structured errors in prod.
- AI-slop output. The LLM's output is parsed JSON, not displayed prose.
- Docstrings restating function names. Comments explain *why*.
- Launching v0.1 on HN. One shot at that front page.

---

## 12. SCOPE.md to write before launch

- Pin saves ~5–20 things/day, not everything. Not a screen recorder.
- English-first. Other languages: when there's demand, not speculatively.
- Browser-only. No OS-level capture. Not on roadmap.
- No native mobile apps. PWA covers it.
- No "AI chat with your memory." Cards, not conversations.
- No team / sharing features beyond single-pin share pages.
- OCR / image: not in v1. Maybe v2 if users ask.
- The $5 Chrome Web Store fee is the one exception to zero-spend.

Link it from the README. Link it when closing out-of-scope issues.

---

## 13. README launch checklist

Before Product Hunt / HN:

- 30-second demo video (pin a page, come back a week later, search it, get a watch notification).
- "How the capture heuristic decides" paragraph with the precision/recall numbers.
- "What leaves your device" exhaustive list.
- Three-line install: Chrome, Firefox, PWA.
- Honest limitation: text-only, English-only, 50 e-commerce domains for price-watch.
- Link to SCOPE.md.
- Link to the eval methodology.

---

## 14. When you're stuck

- Simpler wins.
- Local wins over server.
- Fewer notifications wins over more.
- The capture heuristic test wins over new features.
- If it doesn't fit on free tier, it doesn't ship in v1.

Build it like you'd want to inherit it.
