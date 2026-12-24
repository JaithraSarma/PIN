# 0006: Permissions, automatic capture and no telemetry

Status: accepted, 2026-12-23

## Context

Automatic capture has to see the pages a user visits, and a watch has to fetch a shop's page. Asking for every site at install would show the most alarming prompt a browser has before Pin has done anything useful. Pinning by hand needs far less.

## Decision

At install Pin asks for these and no site:

| Permission | Why |
|---|---|
| `activeTab` | Read the page in front of the user when they pin it, and highlight what they pinned from it when they pin or open the popup |
| `scripting` | Run the page reader, highlight passages, and add or remove the capture script |
| `contextMenus` | "Pin this page" and "Pin selection" |
| `alarms` | Check watches, sync, and finish work after the browser stops the background |
| `notifications` | The one ping of a watch |
| `unlimitedStorage` | Without it Chrome may delete the only copy of the pins |

Site access is optional and asked for when it is needed (`optional_host_permissions`, http and https):

- **One site** when the user confirms a price or stock watch, for that site only. An event watch needs none.
- **All sites** when the user turns on automatic capture. It is off until then.

The prompt can close the popup, so the request is stored first and the background finishes when the permission arrives. A request without a permission is dropped after ten minutes, at the next hourly run.

**Capture.** The script is registered at runtime and removed when the user pauses capture or withdraws the permission. Tabs that are open keep the old script until they reload, so the background also refuses every report while capture is off. The script never starts on a private address or a blocked site, and reads a page once, after 20 seconds of attention. It neither reads nor counts a page while a password field is visible, and it ignores events that the page itself dispatched. Visits are stored as hashes for a week.

**Highlights.** They need no further permission. Pin draws them after a click (the menu or the toolbar button, through `activeTab`) and, while capture is on, when the capture script reports a visit that may be recorded. The script gets no texts back: the background looks up the address that the browser gives for the tab, and the function it runs in the top frame checks the address again. The CSS Custom Highlight API leaves the document alone, but its registry is shared with the page, which can read what is highlighted. The alternative, wrapping the text in elements, shows the page the same and can break it.

**Private windows.** The manifest says `incognito: not_allowed`, so the browser itself keeps Pin out. This also rules out pinning by hand there.

**Messages.** The capture script can send two messages, about its own page only. Everything else is accepted only from Pin's own pages.

**Data consent in Firefox.** Mozilla counts everything personal that leaves the browser as data collection, encrypted or not. Nothing leaves by default, so the manifest declares `required: none` and lists the rest as optional. Firefox asks when the user turns a service on, and lets them take the consent back in the add-on settings. The background checks it before it sends anything to Groq, syncs or makes a page public. Requests that take data down still work without it.

| Mozilla's category | Groq, with the user's key | Sync and sharing |
|---|---|---|
| `authenticationInfo` | The key itself | The emailed sign-in code |
| `browsingActivity` | Hostname of the page | Addresses of pins, encrypted. Shared pages in plain text |
| `websiteContent` | Redacted page text | Text of pins, encrypted. Title and summary of shared pages in plain text |
| `websiteActivity` | | Why a page was pinned automatically, encrypted |
| `personallyIdentifyingInfo` | | Email address |

Two requests are not declared, because they carry nothing about the user: the download of the search model, and a watch reading the shop's own page without cookies.

**Minimum versions.** Chrome 126, the first with `URL.parse`. Firefox 140, the first that understands the data declaration, which has `URL.parse` too (126).

**No telemetry** and no error reporting service. Having nothing to opt in to is simpler and stronger. The record of scored visits that helps to tune capture stays on the device unless the user exports it.

## Consequences

- Granting all sites also covers every watch. Chrome does not ask again.
- Pin does not give a site's permission back when its last watch ends. "Delete everything" gives all of them back, together with Firefox's consent to send data. The browser's settings do so one by one.
- Tabs that were open when capture was turned on are not seen until they reload.
- A page pinned by hand from a private address, such as a bank, is saved but never sent to Groq.
- Tests need site access without a prompt, so a build with `PIN_E2E=1` requires it at install. That build is never published.
