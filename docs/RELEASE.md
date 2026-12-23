# Before a public release

These steps need the owner: they need an account, money, a real browser, a real phone, or time. Work from top to bottom. Tick a step only when you have seen the result yourself.

## 1. Try what has never been tried

The automated tests use stand-ins for all of these.

- [ ] **Chrome, by hand.** Load the normal build (`pnpm build`), not the test build. Then:
  - [ ] Click Pin in the toolbar and pin a page.
  - [ ] Turn on automatic pinning and allow the browser's prompt. Read a long page to the end, leave it, and see if it is saved.
  - [ ] Do it again, but refuse the prompt. Pin should say what is missing.
  - [ ] Start a price watch on a shop. The prompt should name only that shop. The prompt may close the popup. The watch should start all the same.
  - [ ] Take the access away in the browser's settings. Pin should notice.
- [ ] **Firefox, by hand.** The same steps. Also save a Groq key and sign in to sync: Firefox should ask for consent to send data each time.
  <!-- FIREFOX-RESULT: replace the next line with the result in .superpowers/sdd/task-9a-report.md -->
  - An automated check in a real Firefox is still running. Its result belongs here.
- [ ] **A real Groq key.** Create a free one, save it in Pin's settings and pin five different pages. Compare titles and summaries with the pages. Then enter a wrong key and see if Pin says so. With `GROQ_API_KEY` set, `pnpm eval:summary` measures the quality.
- [ ] **A real Supabase project with SMTP.** Follow [SELF_HOSTING.md](SELF_HOSTING.md), including its last check. Sign in with an address outside your Supabase team. Then try "Delete everywhere" and look at the tables: all rows of that user should be gone.
- [ ] **iPhone or iPad.** Open the web app in Safari. Sign in, search, add it to the home screen, and open it without a connection.
- [ ] **A screen reader.** Only automatic checks were done.

## 2. Use it

PIN.md asks for this before a launch.

- [ ] **Watch real products for one to two weeks.** Choose about ten, in several shops. Note every ping, and every price change that Pin missed. One wrong ping is a reason to stop and look.
- [ ] **Collect 100 real pins of your own**, with automatic pinning on. Throw away what is not worth keeping, because that is what labels the data.
- [ ] **Measure automatic pinning on real browsing.** Follow "Using real sessions" in [evals/README.md](../evals/README.md). The target is a precision of 0.75 and a recall of 0.65. **The current version does not meet it**: on the newest of its two made-up test sets the precision is 0.636. If real sessions miss the target too, keep automatic pinning off by default and marked as experimental, or remove it.
- [ ] Put the real numbers in the README, in `packages/ui/src/settings.tsx`, in `packages/ui/src/onboarding.tsx` and in [STORE_LISTING.md](STORE_LISTING.md). All four name "8 of the 22".

## 3. Prepare the repository

- [ ] **Scan the whole history for secrets**, before the first push. The commits were made without gitleaks. [Install it](https://github.com/gitleaks/gitleaks), then run `gitleaks git --redact`.
- [ ] **Choose a licence** and add it as `LICENSE`. There is none now, so nobody else may copy or change the code.
- [ ] **Create the GitHub repository**, push, and see all CI jobs pass. They have never run on GitHub.
- [ ] If you run sync, add the two repository variables for the keep-alive workflow and start it once by hand.
- [ ] Add your name and a contact address to `apps/web/app/privacy/page.tsx`.

## 4. Decide what cannot be changed later

- [ ] **The Firefox id.** It is `pin@pin-memory.local` in `apps/extension/wxt.config.ts`, a placeholder. Choose one under a domain that you own, before the first upload. After that it is permanent: a different id is a different add-on, and users would lose their pins.
- [ ] **Sync in the published build, or not.** With it, you run a service and hold email addresses. Ten full accounts fill the free database.

## 5. Publish

- [ ] Fix the known problems below, or decide that they can wait.
- [ ] Set the version in `apps/extension/package.json` and tag the commit.
- [ ] Run `pnpm zip`. The files are in `apps/extension/.output`: one for Chrome, one for Firefox, and the sources that Firefox asks for. Check that no name contains `e2e`.
- [ ] **Chrome Web Store.** Open a developer account, which costs 5 US dollars once. Upload the Chrome file. Texts are in [STORE_LISTING.md](STORE_LISTING.md).
- [ ] **Firefox Add-ons.** Open a free account. Upload the Firefox file and the sources, with the notes for reviewers.
- [ ] Take screenshots in the sizes that the stores ask for.
- [ ] Record a video of about 30 seconds: pin a page, find it later, get a ping from a watch.
- [ ] When the stores have accepted Pin, put the links and the video in the README. Remove "It is not in any store yet" and the warning about temporary add-ons.

## Known problems

- **The source archive does not give the same style sheet.** Firefox reviewers compare a build from `pin-0.1.0-sources.zip` with the published one. Now the CSS file differs, and so do the names of several files. The background script is the same. The cause: Tailwind looks for class names in every file it finds, and the archive leaves some out. This change to the top of `packages/ui/src/styles.css` made both builds identical in a trial. The web app has not been tried with it.

  ```css
  @import "tailwindcss" source(none);
  @source ".";
  @source "../../../apps/extension/{entrypoints,utils}";
  @source not "../../../**/*.test.{ts,tsx}";
  ```

- **The keep-alive workflow runs twice a week.** Supabase says that a few requests a day are typical for a project that stays awake. Watch for its warning email.
