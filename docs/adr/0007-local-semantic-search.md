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

**Ranking.** A plain loop over every pin: the best passage's cosine similarity, plus up to 0.2 for keywords. A pin is shown at similarity 0.55 or more, or when more than half of the query's words occur in it. Related pins need 0.62 between mean vectors. On 12 short texts, the right page scored 0.60 to 0.76 and pages on other topics at most 0.58; for page to page, the same topic gave 0.56 to 0.75 and other topics at most 0.59. That is a small, self-written sample.

## Measurements

Windows laptop, 2026-12-23. The scan ran in Node 24 (`pnpm bench:search`) on synthetic pins with 5 passages and about 6,000 characters each. It excludes reading pins from IndexedDB. Medians:

| | 1,000 pins | 10,000 pins |
|---|---|---|
| Meaning and keywords | 34 ms | 314 ms |
| Keywords alone | 24 ms | 220 ms |
| Related pins | 28 ms | 270 ms |

The rest ran in the built extension in Chromium (`pnpm eval:search`):

| | |
|---|---|
| First query, including the download on a fast line | 3.4 to 5.5 s |
| First query after a browser restart, offline | 0.8 s |
| Next query | about 50 ms |
| Longest possible pin, 15 passages | 10 to 13 s |
| Right page first | 17 of 18 queries |
| Store zip, before and after | 0.15 MB, 3.99 MB |

## Consequences

- At 10,000 pins a search takes a third of a second, so the interface should wait for a pause in typing. An index is worth adding only if people get that far.
- Hugging Face sees the IP address of whoever downloads the model. The privacy page must say so.
- The model reads English. Other languages mostly fall back to keywords, and languages written without spaces match poorly.
- **Firefox** runs the same `background.js` in an event page, which is an ordinary page rather than a worker. The script was run in an extension page in Chromium and embeds there. It has not been run in Firefox itself, including whether the 20-second call keeps the event page alive.
- The PWA uses the same `createEmbed`. It needs the same alias and its own copy of the `.wasm` file; with the default WebGPU build the glue code and the file would not match.
- `pnpm eval:search` needs the network, so CI does not run it. Run it after every upgrade of transformers.js.
