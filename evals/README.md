# Evals

## Capture

`pnpm eval:capture` scores the capture heuristic (`packages/core/src/capture`) on labelled browsing
sessions. It checks each holdout file separately and fails when precision is under 0.75 or recall is
under 0.65 on either.

**These sessions are synthetic.** They were invented to resemble a week of browsing, hard
cases included. The numbers show that the heuristic agrees with that judgement. They do not show how
well it works on real browsing.

- `dev.json`: 124 sessions to tune on. `pnpm eval:capture --dev` runs it alone, lists each mistake,
  and never reads the holdout files.
- `holdout-2.json` and `holdout-3.json`: do not read them or tune on them. The runner prints only
  their totals.

### Results

| Version | Holdout | Precision | Recall | Target met |
|---|---|---|---|---|
| v1 | first set, 50 sessions | 0.800 | 0.632 | No, recall is under 0.65 |
| v2 | `holdout-2.json`, 100 sessions | 0.848 (28/33) | 0.737 (28/38) | Yes, run once on 2026-12-23 |
| v3 | `holdout-2.json`, second use | 0.833 (25/30) | 0.658 (25/38) | Yes |
| v3 | `holdout-3.json`, 60 sessions, first use | 0.636 (14/22) | 0.667 (14/21) | **No, precision is under 0.75** |

**v3 ships and does not meet the launch target.** Half of `holdout-3.json` is people going through
many similar pages, where the page they want looks much like the ones they skip. v2 saved
such pages on sight; it was not measured on this set. There is no v4 tuned on more invented sessions: that would
fit one author's imagination. The next version should come from real sessions (below), and Pin should
not launch publicly before the target is met on them. The author of `holdout-3.json` had read the
`skim-` sessions in `dev.json`, though never the scorer.

CI runs `pnpm eval:capture --ci`, which fails if either holdout gets worse than this table.

There is a second holdout because v1 missed the target and its mistakes were then studied to make
v2. A set that has been studied can no longer test anything, so its 50 sessions moved into
`dev.json` (ids `holdout-01` to `holdout-50`).

v3 exists because code review found that v2 saved job ads, events and expensive products on page
type alone. A 15 second glance was enough, so skimming thirty job ads would have saved thirty pages.
In v3 those page types count only as far as the visit shows engagement: time and scroll, a return,
or a selection or copy. The price is that a glance at something truly wanted is now missed too.
`dev.json` gained 24 sessions of this kind (ids `skim-01` to `skim-24`), written by the same worker that
wrote the rule, so the tuning figure is flattering on them.

**`holdout-2.json` is being used a second time.** Nobody tuned on its sessions, but its v2 totals
were known before v3 was written, so its v3 result only shows that nothing regressed.
`holdout-3.json` is the fresh test.

### Departures from PIN.md 5.1

- An event or job posting is a candidate without meeting the other rules, because it has a date
  people want back. It still needs some engagement to score high enough.
- A video page is a candidate after 90 seconds without the scroll rule, because it barely scrolls.
- A page being edited (its path ends in `/edit`) is never saved. It is the user's own writing.
- The price rule starts at about 50 US dollars. Other currencies are converted with a rough table;
  a missing currency is read as dollars and an unlisted one gives no price signal.

### Departures from PIN.md 5.5 and 9

- 5.5 asks for the summary and watch evals every night. The watch eval runs in CI on every change,
  which is more often. The summary eval runs only by hand. Running it every night was left out, and no
  reason was recorded.
- 9 asks for a browser test that runs 20 captured sessions. `e2e/background.spec.ts` visits 7 pages.
  The rest was left out, and no reason was recorded.

### Using real sessions

Pin logs every visit it scores: the feature values, the score, and no URL. It adds a label when you
show what the page was worth to you. Deleting an automatic pin labels it `ignore`. Opening one from
Pin, putting a watch on it, or pinning by hand a page that Pin had passed over labels it `save`. The
newest 2,000 visits are kept.

1. Export your data in Pin's settings. The rows are under `captureLog` in that file, as
   `{ id, features, score, label }`. Keep those whose `label` is not null.
2. Split them at random into `dev.json` and one holdout file, and list that file in `HOLDOUTS` in
   `run.ts`. Each file is a JSON array of rows. The runner accepts `{ id, features, label }` as well as the synthetic `{ id, signals, label }`.
3. Tune on the new `dev.json`, then run the holdout once.

Two limits. Logged rows test the weights only: the candidate rules and vetoes ran before the row was
written. And feature values depend on the feature table, so rows logged before a feature was added,
removed, reordered or redefined must be thrown away.
