# Evals

## Capture

`pnpm eval:capture` scores the capture heuristic (`packages/core/src/capture`) on labelled browsing
sessions. It fails when holdout precision is under 0.75 or recall is under 0.65.

**These sessions are synthetic.** They were written by hand to resemble a week of browsing, hard
cases included. The numbers show that the heuristic agrees with that judgement. They do not show how
well it works on real browsing.

- `dev.json`: tune on this. `node evals/capture/run.ts dev` runs it alone and lists each mistake.
- `holdout.json`: do not read it or tune on it. The runner prints only its totals. Once someone
  changes the weights in response to a holdout result, it is no longer a holdout set.

### Using real sessions

Pin records each page it scores in `captureLog`, in the extension's own database. A row holds the
feature values, the score, and a `save` or `ignore` label once there is one. It holds no URL, so
rows can be used here without revealing what was browsed.

1. In the extension's service worker console, read all rows of the `captureLog` store in the `pin`
   IndexedDB database, and keep those whose `label` is not null.
2. Split them at random into `dev.json` and `holdout.json`. Each file is a JSON array of rows. The
   runner accepts `{ id, features, label }` as well as the synthetic `{ id, signals, label }`.
3. Tune on the new `dev.json`, then run the holdout once.

Two limits. Logged rows test the weights only: the candidate rules and vetoes ran before the row was
written. And feature values depend on the feature table, so rows logged before a feature was added,
removed, reordered or redefined must be thrown away.
