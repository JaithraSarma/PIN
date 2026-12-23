# Evals

## Capture

`pnpm eval:capture` scores the capture heuristic (`packages/core/src/capture`) on labelled browsing
sessions. It fails when holdout precision is under 0.75 or recall is under 0.65.

**These sessions are synthetic.** They were invented to resemble a week of browsing, hard
cases included. The numbers show that the heuristic agrees with that judgement. They do not show how
well it works on real browsing.

- `dev.json`: 100 sessions to tune on. `pnpm eval:capture --dev` runs it alone, lists each mistake,
  and never reads the holdout file.
- `holdout-2.json`: do not read it or tune on it. The runner prints only its totals.

### Results

| Version | Holdout | Precision | Recall | Target met |
|---|---|---|---|---|
| v1 | first set, 50 sessions | 0.800 | 0.632 | No, recall is under 0.65 |
| v2 | `holdout-2.json`, 100 sessions | 0.848 (28/33) | 0.737 (28/38) | Yes, run once on 2026-12-23 |

There is a second holdout because v1 missed the target and its mistakes were then studied to make
v2. A set that has been studied can no longer test anything, so its 50 sessions moved into
`dev.json` (ids `holdout-01` to `holdout-50`). If v2 is ever tuned in response to its own holdout
result, it needs a third set.

### Departures from PIN.md 5.1

- An event or job posting is a candidate however short the visit. People read the date and leave,
  and the date is what they want back.
- A video page is a candidate after 90 seconds without the scroll rule, because it barely scrolls.
- A page being edited (its path ends in `/edit`) is never saved. It is the user's own writing.
- The price rule starts at about 50 US dollars. Other currencies are converted with a rough table;
  a missing currency is read as dollars and an unlisted one gives no price signal.

### Using real sessions

Pin records each page it scores in `captureLog`, in the extension's own database. A row holds the
feature values, the score, and a `save` or `ignore` label once there is one. It holds no URL, so
rows can be used here without revealing what was browsed.

1. In the extension's service worker console, read all rows of the `captureLog` store in the `pin`
   IndexedDB database, and keep those whose `label` is not null.
2. Split them at random into `dev.json` and `holdout-2.json`. Each file is a JSON array of rows. The
   runner accepts `{ id, features, label }` as well as the synthetic `{ id, signals, label }`.
3. Tune on the new `dev.json`, then run the holdout once.

Two limits. Logged rows test the weights only: the candidate rules and vetoes ran before the row was
written. And feature values depend on the feature table, so rows logged before a feature was added,
removed, reordered or redefined must be thrown away.
