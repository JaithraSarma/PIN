# 0006: Permissions, automatic capture and no telemetry

Status: accepted, 2026-12-23

## Context

Automatic capture has to see the pages a user visits, and a watch has to fetch a shop's page. Asking for every site at install would show the most alarming prompt a browser has before Pin has done anything useful. Pinning by hand needs far less.

## Decision

At install Pin asks for these and no site:

| Permission | Why |
|---|---|
| `activeTab` | Read the page in front of the user when they pin it |
| `scripting` | Run the page reader, and add or remove the capture script |
| `contextMenus` | "Pin this page" and "Pin selection" |
| `alarms` | Check watches, sync, and finish work after the browser stops the background |
| `notifications` | The one ping of a watch |
| `unlimitedStorage` | Without it Chrome may delete the only copy of the pins |

Site access is optional and asked for when it is needed (`optional_host_permissions`, http and https):

- **One site** when the user confirms a price or stock watch, for that site only. An event watch needs none.
- **All sites** when the user turns on automatic capture. It is off until then.

The prompt can close the popup, so the request is stored first and the background finishes when the permission arrives. A request without a permission is dropped after ten minutes, at the next hourly run.

**Capture.** The script is registered at runtime and removed when the user pauses capture or withdraws the permission. Tabs that are open keep the old script until they reload, so the background also refuses every report while capture is off. The script never starts on a private address or a blocked site, and reads a page once, after 20 seconds of attention. It reads nothing while a password field is visible. Visits are stored as hashes for a week.

**Private windows.** The manifest says `incognito: not_allowed`, so the browser itself keeps Pin out. This also rules out pinning by hand there.

**Messages.** The capture script can send two messages, about its own page only. Everything else is accepted only from Pin's own pages.

**No telemetry** and no error reporting service. Having nothing to opt in to is simpler and stronger. The record of scored visits that helps to tune capture stays on the device unless the user exports it.

## Consequences

- Granting all sites also covers every watch. Chrome does not ask again.
- Pin does not give a site's permission back when its last watch ends. "Delete everything" gives all of them back, and the browser's settings do so one by one.
- Tabs that were open when capture was turned on are not seen until they reload.
- A page pinned by hand from a private address, such as a bank, is saved but never sent to Groq.
- Tests need site access without a prompt, so a build with `PIN_E2E=1` requires it at install. That build is never published.
