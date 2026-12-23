# 0007: Search by meaning inside the browser

Status: accepted, 2026-12-23

## Context

Recall has to work on a vague memory of a page, and page text must not leave the device to do it. So the embedding model runs in the extension. In Chrome that means a Manifest V3 service worker, which forbids dynamic `import()`, remote code, and WebAssembly without `wasm-unsafe-eval`.

## Decision

**Model.** `Xenova/bge-small-en-v1.5`, 8-bit, at a fixed revision, through transformers.js 4.3.2. It is 34 MB, downloaded from Hugging Face on first use and kept in Cache Storage. Vectors use the first token (CLS), as the model's authors specify, and queries carry the prefix it was trained with. Texts are embedded one at a time, because the quantised model scales a whole batch together.

**Runtime.** It runs in the service worker itself, so no offscreen document is needed. Three settings make this work, in `wxt.config.ts` and `core/src/search/embed.ts`:

- `onnxruntime-web/webgpu` is aliased to the CPU build that contains its own glue code, so nothing is imported dynamically.
- The matching 14 MB `.wasm` file ships in the package, and `wasmPaths` points to it. The CDN fallback is cut out of the bundle. The build fails if an upgrade changes that code.
- One thread. More would need a dynamic import.

The revision is set in `remotePathTemplate`, not through the `revision` option. Even with that option, transformers.js looks for some files on `main`, and by its source one of those lookups is never cached, so it would go to the network at every start and fail offline.

Chrome stops an idle worker after 30 seconds and a download does not count as activity, so the worker calls a cheap extension API every 20 seconds while it embeds.

**Ranking.** A plain loop over every pin: the best passage's cosine similarity, plus up to 0.2 for keywords. A pin matches closely at similarity 0.6 or more, or when more than half of the query's words occur in it.

The first floor, 0.55, came from 12 pages and let nonsense match short and non-English pins. It was reset on 25 pages and then tried on queries it had not been chosen on, over 57 pages that include short, German and Japanese ones:

| | Floor 0.55 | Floor 0.6 |
|---|---|---|
| Chosen on: right page in the first three | 18 of 18 | 17 of 18 |
| Chosen on: something shown when no page fits | 16 of 21 | 0 or 1 of 21 |
| Unseen: right page in the first three | 25 of 28 | 17 of 28 |
| Unseen: something shown when no page fits | 17 of 32 | 2 of 32 |

The two kinds of query overlap between 0.55 and 0.6. Losing a third of the unseen answers is too much for a tool meant for half-remembered pages. So when no pin matches closely, the nearest ones at 0.55 or more are returned, three at most, with `isWeak` set, and the interface says that nothing matches closely. In the browser, with that fallback:

| | Close | Weak | Not in the first three |
|---|---|---|---|
| Chosen on: right page | 17 | 1 | 0 of 18 |
| Unseen: right page | 17 | 7 | 4 of 28 |

| | Close | Weak | Nothing shown |
|---|---|---|---|
| Chosen on: no page fits | 1 | 14 | 6 of 21 |
| Unseen: no page fits | 2 | 15 | 15 of 32 |

Of the four lost answers, two are below 0.55, one is pushed out by three nearer pages, and one ("boil water for tea") is hidden because its words occur in two other pages. That is one query in 28, so close matches still hide weak ones.

Floors relative to the median pin, or with the average pin subtracted, did a little better on unseen queries but change with the collection and break down with few pins.

**Related pins** do subtract the average pin before comparing, and need 0.4 after that. Without it no floor works: two unrelated Japanese pages reach 0.80, while two pages on one topic reach at most 0.75. On the 57 pages this cut links between different topics from 90 to between 6 and 8, all of them between two pages in the same foreign language, and links within a topic from 12 to 8. With only two pins, nothing is ever related.

## Measurements

Windows laptop, 2026-12-23. The scan ran in Node 24 (`pnpm bench:search`) on synthetic pins with 5 passages and about 6,000 characters each. It excludes reading pins from IndexedDB. A result's passage is cut from the text only when it is read, so results that are not on screen cost nothing. Medians:

| | 1,000 pins | 10,000 pins |
|---|---|---|
| Meaning and keywords | 22 ms | 250 ms |
| Keywords alone | 12 ms | 140 ms |
| Related pins | 34 ms | 370 ms |

The rest ran in the built extension in Chromium (`pnpm eval:search`):

| | |
|---|---|
| First query, including the download on a fast line | 3.4 to 5.5 s |
| First query after a browser restart, offline | 0.8 s |
| Next query | about 50 ms |
| Longest possible pin, 15 passages | 10 to 13 s |
| Store zip, before and after | 0.15 MB, 3.99 MB |

## Consequences

- At 10,000 pins a search takes a quarter of a second, so the interface should wait for a pause in typing. An index is worth adding only if people get that far.
- Hugging Face sees the IP address of whoever downloads the model. The privacy page must say so.
- The model reads English. Pages in other languages, and very short ones, get vectors that say little about them, so they are mostly found by keywords. Languages written without spaces match poorly.
- **Firefox** runs the same `background.js` in an event page, which is an ordinary page rather than a worker. It was run in Firefox 140 and 162: the model downloads and search by meaning works. Firefox stops an idle event page after 30 seconds too, and the 20-second call kept it alive through a download slowed to 104 seconds. `node e2e/firefox.ts <path of the firefox program>` repeats all but the slow download.
- The PWA uses the same `createEmbed`. It needs the same alias and its own copy of the `.wasm` file; with the default WebGPU build the glue code and the file would not match.
- The pages and queries behind the floors are self-written. A large real collection offers more chances for an unrelated match, so expect more of them than shown here.
- `pnpm eval:search` needs the network, so CI does not run it. Run it after every upgrade of transformers.js.
