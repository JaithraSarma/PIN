# 0005: Encrypted sync, merged on the device

Status: accepted, 2026-12-23

## Context

Pins must sync without the server reading them. Search and filters run on the device, so the server has no use for hostnames, tags or watch types. The blueprint asked for "Argon2id, 600k iterations". That number belongs to PBKDF2. With Argon2id it would take hours.

## Decision

**Keys.** Argon2id (64 MiB, 3 passes, 1 lane) turns the passphrase into a key that wraps a random AES-256-GCM key. The parameters are constants in the code, tied to the vault version. The server cannot weaken them. The unwrapped key is stored as a non-extractable `CryptoKey`.

**Rows.** The whole pin is gzipped and encrypted, including vectors and whether it was deleted. The pin id and `updatedAt` are authenticated with it, so the server cannot swap rows or relabel an old version as new.

**Merging.**
- The last write wins. A watch that has fired stays fired. Between two different watches, the one armed later wins.
- Deletion is final for a pin id.
- If two pins have the same URL, the one pinned later survives and takes over the other's watch, share and selection. The smaller id decides a tie. `pinnedAt` never changes for a pin, so every device picks the same one. Choosing by id alone would let a hostile server bring back a deleted pin and have it replace the pin that followed it.
- An outcome that differs from the server's copy gets a higher `updatedAt` and is pushed again.

**Cursor.** Each device stores the last `rev` it applied, in the same transaction as the rows. It never moves it because of its own push, since another device may have pushed just before.

**Unreadable rows** are counted in every sync result and fetched again each time, since a newer version of Pin may be able to read them.

## Consequences

- A forgotten passphrase cannot be recovered. Changing it is not supported yet.
- Two edits to different fields of one pin do not combine: the later one wins. This includes a watch armed on one device while the pin is edited, a moment later, on another that has not synced.
- A share can lose its pin: when a device that did not know about it edits the pin later, or when both pins of a merged pair were shared. Merging share ids would undo unsharing instead. So `listShares` asks the server for every public page, and `deleteShareById` removes one without a pin.
