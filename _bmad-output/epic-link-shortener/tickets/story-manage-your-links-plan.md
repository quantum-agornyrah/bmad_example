---
title: 'Manage your links'
type: feature
ticket: 3
created: '2026-12-07'
status: built
baseline_revision: '7e9f8c917e04527a4dccaaed154b067e1dead0fb'
route: full
route_source: pinned
risk: low
review: 'quick'
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context: [AGENTS.md]
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Links accumulate invisibly — there is no way to see every link this app has created, and no way to remove one. A link the user deleted must also stop landing visitors on the original page.

**Approach:** The server exposes its store to the UI: a list endpoint (`GET /api/links`) and a delete endpoint (`DELETE /api/links/<short>`). The app renders a "Your links" section under the forms — short URL, original URL, when it was made, and a delete button per row. Deleting leaves a tombstone stub (user decision 2026-12-07) so a visitor opening the short name sees the dedicated "this link is no longer active" page and never the original.

## Boundaries & Constraints

**Always:**
- The list shows every live link: full short URL, the original URL, and when it was made (human-readable), newest first.
- Deleting a link removes it from the list and kills its redirect — a visitor can never reach the original page of a deleted link (epic C2).
- Delete keeps a tombstone stub (`deleted: true`) in the store in place of the entry; the stub is excluded from the list and never redirects — visitors of a deleted name get "this link is no longer active" (status 410 Gone); a never-existed name still gets the story 1 "no such link" 404 page.
- A deleted name is FREE again: a custom-name request for it replaces the tombstone with the new link (200), same rules as any free name.
- The deleted-link page shows the exact PRD wording "this link is no longer active".
- Deleting one link leaves every other link redirecting exactly as before.
- Story 1 + 2 behavior is untouched: the existing 30 tests stay green and unchanged.
- Plain `node:http`, no framework, one `server.js`; comments keep the plain-language style (AGENTS.md).

**Never:**
- No expiry, no QR codes — ticket 4. No editing/renaming links. No click counters, no accounts, no confirm-dialog library.
- No changes to `generateOptions`/`validateUrl`/`validateCustomName` semantics; no new dependencies; no changes to `electron/main.js`.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| List links | `GET /api/links` after creating links | 200 `{links:[{short,longUrl,created,kind}…]}` newest first | No error expected |
| List empty | `GET /api/links` with no links | 200 `{links:[]}` | No error expected |
| Delete live link | `DELETE /api/links/<short>` | 200 `{deleted:"<short>"}`; tombstone stub written to store + disk; gone from list | No error expected |
| Delete unknown or already-deleted | `DELETE /api/links/never-existed` (or the same short twice) | 404 `{error:"no such link"}`; nothing changed | UI treats as already-gone: refresh list |
| Deleted short opened | `GET /<deleted>` after the above | 410 HTML page showing "this link is no longer active"; NOT the original page | — |
| Never-existed short | `GET /<never-existed>` | Unchanged story 1 behavior: 404 "no such link" page | — |
| Deleted name reused | `POST /api/shorten` `{url, custom:"<deleted>"}` | 200, link created fresh under that name — tombstone replaced | — |
| Other links survive | delete one of two links, `GET /<other>` | unchanged 302 with exact `Location` | No error expected |
| Regression | story 1/2 flows (3-option shorten, custom, taken, malformed, invalid) | unchanged responses and persistence | unchanged |

</frozen-after-approval>

## Code Map

- `link-shortener/server.js` — the change point. Router inside `createServer`: add `GET /api/links` and `DELETE /api/links/<short>` branches BEFORE the existing `handleGet` call (the `/api/…` paths must never reach the store-lookup redirect logic; `shortNameFromPath` would otherwise treat `links` as a short name). Update the 405 `allow` header to include DELETE. Reuse unchanged: `sendJson`, `saveStore`, `fail500`, `Object.hasOwn` lookup pattern. `handleGet` and `tryServeStatic` otherwise untouched.
- `link-shortener/src/App.vue` — new "Your links" `<section>` under the two forms: rows of short URL (anchor to the short link) + original URL + created time + delete button. `loadLinks()` via `fetch('/api/links')` on mount, after each successful shorten/custom, and after each delete. Date via `new Date(created).toLocaleString()`. Reuse existing error refs for delete failures. New server strings must mirror the server (same lockstep rule as the header comment).
- `link-shortener/test/routes.test.js` — add tests for the matrix rows (hermetic pattern as today; the `shorten()` helper already exists). Existing 12 route tests must not change.
- `link-shortener/electron/main.js` — do NOT touch.
- `AGENTS.md` (root) — stack + plain-language-comment rules govern the code.

## Tasks & Acceptance

**Execution:**
- [x] `link-shortener/server.js` -- add `GET /api/links` (own, non-deleted entries mapped to `{short,longUrl,created,kind}`, newest first) and `DELETE /api/links/<short>` (hasOwn + live check → mark the entry `deleted: true` and `saveStore` → 200 `{deleted}`; unknown or already-deleted → 404 `{error:"no such link"}`); route both before `handleGet`, extend the 405 allow list; in `handleGet` a `deleted` stub answers the "no longer active" page (410) instead of redirecting; the custom-name free-check treats a stub as free (new link replaces it) -- whole backend
- [x] `link-shortener/src/App.vue` -- "Your links" section: `links` ref + `loadLinks()`, render rows (short link anchor, original URL, `toLocaleString` date, kind badge, Delete button), call `loadLinks()` on mount + after create + after delete; on delete failure show the server error -- whole frontend
- [x] `link-shortener/test/routes.test.js` -- add tests: list shape + newest-first order; empty store → `[]`; delete live → 200 + stub on disk + gone from list; delete unknown or twice → 404 + nothing changed; other link still 302s after a delete; deleted short → 410 + exact "this link is no longer active", never the original; never-existed short → unchanged 404; deleted name requested as custom → 200 fresh link -- proves the I/O matrix
- [x] Verification cleanup per plan below; commit local only -- hygiene

**Acceptance Criteria:**
- Given several links exist (generated and custom), when the app loads, then the "Your links" section shows every live link with its short URL, original URL, and creation time, newest first.
- Given the list shows a link, when its delete is clicked, then it disappears from the list and no longer appears in `GET /api/links`.
- Given a deleted short name, when a visitor opens it, then they see "this link is no longer active" and are NOT sent to the original page; every other link still redirects exactly as before.
- Given story 1/2 flows, when used after this change, then all 30 existing tests stay green and the behavior is identical.

## Implementation Notes

## Plan Change Log

## Review Triage Log

- Verdicts: high 0 · medium 0 · low 3 · false 0 · maybe-false 0 + 1 plan-doc finding (quick lens, pass 1)
- low | patch | `server.js handleListLinks` comment — "ties keep the order the links were created in" is not what actually happens: `Object.keys` enumerates integer-like keys (all-digit codes like `23456` are legal) in ascending numeric order, not insertion order. Verified against ECMA-262 key ordering + `ALPHABET`. Spec-neutral (tie order deliberately unpinned) but the comment asserts a false guarantee. Action: correct the comment.
- low | patch | `server.js handleShorten` custom taken-check — `store[name].deleted` throws on a `null` entry value (possible via hand-edited `data/links.json`; `loadStore` accepts any object), turning the baseline's 409 into a 500. Verified: the other three call sites all value-guard (`entry &&` / filter / `!entry`); this one doesn't — an eroded invariant. Action: add the same truthiness guard.
- low | rejected | `server.js handleDeleteLink` — tombstone applied in memory before `saveStore`; a save failure leaves memory/disk diverged until restart. Real, but only reachable under disk failure (not everyday use), it replicates the identical write-then-save pattern of `handleShorten` already shipped accepted twice (same class rejected in S-2's triage), and the fix adds a rollback branch (more than a direct correction) — rejected per the low-finding rule.
- rejected | plan-doc finding (stale counts: "Existing 11 route tests" — baseline actually has 12; "~36" vs actual 37). Rule: plan-file findings with no code defect are rejected; no code deviation exists. Doc numbers corrected as housekeeping (non-frozen).
## Design Notes

- Two endpoints under the existing `/api/` namespace, matched literally before the short-name logic — the same reason `api` is reserved for short names: `/api/…` belongs to the server.
- The list is derived from the store (single source of truth), not a second parallel record — story 4's expiry will list/delete the same rows for free.
- Delete uses `Object.hasOwn` before removal (the story 2 lesson): `DELETE /api/links/constructor` must 404, not "delete" an inherited property.
- Live-check safety (hard-won in story 2): run the standalone server on a NON-3000 port via `PORT=…`, capture node's OWN pid (never a subshell's), back up `data/links.json` before the check, restore after, and verify the md5 is unchanged.

## Verification

**Commands:**
- `cd link-shortener && npm test` -- expected: all tests pass (existing 30 + new list/delete tests, roughly 36; 0 fail, 0 skipped)
- `cd link-shortener && npm run build` -- expected: Vite build succeeds
- Live check (per the Design Notes safety procedure: backup `data/links.json` + md5, `PORT=3102 node server.js` capturing node's own pid, `npm run build` first, curl, kill by pid, restore, verify md5 identical, remove `dist/`):
  - shorten two URLs, then `GET /api/links` -- expected: 200, both links, newest first, each with short/longUrl/created/kind
  - `DELETE /api/links/<one short>` -- expected: 200; `GET /api/links` no longer lists it; the OTHER short still 302s with exact Location
  - open the deleted short -- expected: 410 + the "this link is no longer active" page (NOT a redirect); a never-existed short still shows 404 "no such link"
  - `DELETE` the same short again -- expected: 404 `{error:"no such link"}`
  - `POST /api/shorten` plain -- expected: unchanged 200 with 3 generated options

**Manual checks (if no CLI):**
- The "Your links" section rendering (rows, dates, delete button, row removal) is inspection-only here; the user verifies the feel with `npm start`.
