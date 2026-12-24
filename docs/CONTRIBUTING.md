# Working on Pin

Read [SCOPE.md](../SCOPE.md) before you propose a feature. The [decisions](adr) say why things are as they are. A change that goes against one of them needs a new decision, on one short page: context, decision, consequences.

## Set up

You need Git, Node.js 24 and pnpm 11.

```sh
pnpm install
pnpm exec playwright install chromium
```

The second command downloads the browser for the end-to-end tests. If [gitleaks](https://github.com/gitleaks/gitleaks) is installed, it scans each commit for secrets. Without it you see a warning, and CI scans instead.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Opens Chrome with the extension and reloads it when you change something |
| `pnpm dev:firefox` | The same for Firefox |
| `pnpm --filter @pin/web dev` | The web app, at <http://localhost:3000> |
| `pnpm check` | Types, lint and format |
| `pnpm format` | Fixes the format |
| `pnpm test` | Unit tests. About 40 seconds |
| `pnpm test:coverage` | The same, with coverage. Fails if the privacy or sync code is not fully covered |
| `pnpm e2e` | Builds the extension and drives it in Chromium. About 2 minutes |
| `pnpm e2e:web` | Builds the web app and drives it in Chromium. About 2 minutes |
| `pnpm build` | Builds the extension for both browsers |
| `pnpm zip` | Makes the files for the stores |

Do not run `pnpm e2e` and `pnpm eval:search` at the same time. Both rebuild the same folder.

## Where things are

| Folder | What is in it |
|---|---|
| `packages/core` | All logic that needs no browser extension: privacy, scoring, search, watches, sync |
| `packages/ui` | React components used by both apps |
| `apps/extension` | The extension |
| `apps/web` | The web app |
| `supabase` | The database: tables, rules and functions, and their tests |
| `e2e`, `apps/web/e2e` | End-to-end tests |
| `evals` | Measurements of quality |

## Tests

- No test uses the network. `supabase/tests/stand-in.ts` stands in for a Supabase project. It runs the real migration in a small Postgres, with its access rules.
- The extension under test is built with `PIN_E2E=1`. It has access to all sites from the start, because a test cannot click the browser's own prompt. Never publish that build.
- A test of speed measures processor time, with `packages/core/testing/cpu-time.ts`. A clock on the wall makes tests fail when the computer is busy.

## Measurements

| Command | What it measures | In CI |
|---|---|---|
| `pnpm eval:capture` | Automatic pinning. **It fails now**, because one of the two test sets misses the target | With `--ci`, which fails only when a result gets worse |
| `pnpm eval:watch` | Whether watches notice changes, on 42 made-up pairs of pages | Yes |
| `pnpm eval:summary` | Titles and summaries, on made-up texts. Also asks Groq when `GROQ_API_KEY` is set | No |
| `pnpm eval:search` | Search with the real model in the real extension. Needs the network | No |
| `pnpm bench:search` | Speed of search | No |

Do not open `evals/capture/holdout-2.json` or `holdout-3.json`. They are only worth something as long as nobody has tuned on them. [evals/README.md](../evals/README.md) explains.

## Adding a field to a pin

Old versions of Pin and old exports stay in use, so:

- Give the field a default in the schema in `packages/core/src/sync/crypto.ts`, with `.default()` or `.optional()`. Without one, every existing pin in the cloud and every existing export becomes unreadable.
- Add it to pins that are stored already, with a new Dexie `version()` and an `upgrade()` in `packages/core/src/db.ts`. An `.optional()` field that may stay absent needs none.
- Versions that do not know the field keep it when they edit, sync, export or import a pin. They refuse a pin with a new value in an existing field, such as another `source`, or with a new type for one. Add a new field instead.
- Never call a field `id`, `updatedAt` or `deleted`. Those are removed from the content of a pin.
- Do not change `packages/core/src/sync/version-1.json`. It holds a row and an export of the first version, and the tests must always be able to read them.

## House rules

- Page text leaves the device only in the ways listed in the [list of requests](HOW_IT_WORKS.md#what-leaves-your-device). A new request also needs a line there, in `packages/ui/src/leaves.tsx` or `apps/web/app/settings/web-leaves.tsx`, and in `apps/web/app/privacy/page.tsx`.
- A watch is marked as fired in the database before its notification is shown. The notification never says what changed.
- Web pages are hostile input. Never use `innerHTML`, and only make links of http and https addresses.
- Versions of dependencies are exact.
- Text in the interface is short and plain.
