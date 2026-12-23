# 0004: Use Groq only with the user's own key

Status: accepted, 2026-12-23

## Context

The blueprint has a model write the title, summary and entities of every pin. A key shipped with the extension would be public within a day. Hiding it behind a proxy would mean a server that reads page text, which the blueprint forbids.

## Decision

Every pin first gets a title and summary from the page itself: its title without the site name, its description or first sentences, and its product name. This needs no network.

If the user enters a Groq key, `openai/gpt-oss-20b` improves on that.

- Groq receives at most 6,000 characters of redacted text and the hostname. It never receives the address.
- The request uses Groq's strict JSON schema mode. In that mode every field must be required and extra fields are forbidden. The documentation does not list length limits as supported, so Pin checks lengths itself.
- `reasoning_effort` is `low` and `include_reasoning` is false. `reasoning_format` is not supported by this model.
- The page text sits between random markers and is described as untrusted. That lowers the risk of a page steering the model but cannot remove it, so the answer is checked too: lengths, emoji, first person, and entity names that must appear in the text.
- An invalid answer is asked for once more. After that the local version stays.
- The model does not choose the watch. A date, a price or a stock status in the page's markup decides that.

## Consequences

- Pin works without a key, with plainer summaries.
- A page can still influence its own title and summary. Both are shown as plain text and trigger nothing.
- Rate limits belong to the user's Groq account. Pin waits as long as Groq asks.
