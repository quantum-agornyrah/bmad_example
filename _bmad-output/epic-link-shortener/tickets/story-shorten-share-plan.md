---
title: 'Shorten & share'
type: feature
ticket: 1
created: '2026-12-03'
status: built
baseline_revision: 63a0aeebfe0ddf34c47e8c0f5f238cbdb19853c1
route: full
route_source: pinned
risk: low
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** There is no app yet. Pasting a long URL should yield 3 shareable short links — a random mix of short codes and readable slugs — and a person who clicks one must land on the original page. Invalid input must be rejected with no link created.

**Approach:** A small new Node + Express app in `link-shortener/` with a JSON file store. `POST /api/shorten` validates the URL, generates the 3 options (all persisted as real links), and a single page shows them with one-click copy; `GET /:short` 302-redirects to the original page.

## Boundaries & Constraints

**Always:**
- Every generated option is a real persisted link — "picking" one only decides which to copy.
- Invalid input shows "that doesn't look like a valid URL" and creates nothing.
- Redirects are 302 and land exactly on the original page.

**Never:**
- No user accounts, no click counters (v1 out).
- No custom short names (ticket 2), no link list / delete / "no longer active" (ticket 3), no expiry or QR (ticket 4).
- No database, nothing beyond Express as a dependency, no auth, never push to a remote.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Shorten valid URL | `https://example.com/a/very/long/path` | 200 with exactly 3 options — 2 slugs + 1 code or 2 codes + 1 slug — all persisted | No error expected |
| Invalid URL | `not a link` | 400 + "that doesn't look like a valid URL" | Shown inline on the page; store unchanged |
| Empty input | `""` or whitespace | 400 + same message | Same as above |
| Redirect existing | `GET /ab3fz` (exists) | 302 → original URL | No error expected |
| Unknown short | `GET /zzzzz` (absent) | 404 page "no such link" | Ticket 3 later owns "no longer active" for deleted links |
| Duplicate long URL | same URL as an existing link | new 3 options created (duplicates allowed) | No error expected |

</frozen-after-approval>

## Code Map

Greenfield: no app code exists. Everything below is created new.

- `link-shortener/` — the new app folder (monorepo root untouched)
- `.gitignore` — created at root: `link-shortener/node_modules/`, `link-shortener/data/`

## Tasks & Acceptance

**Execution:**
- [x] `link-shortener/package.json` -- Express dependency, `start` (node server.js) and `test` (node --test) scripts -- foundation
- [x] `link-shortener/server.js` -- Express app: serve `public/`, `POST /api/shorten` (validate, generate 3 options, persist all, return them), `GET /:short` (302, or 404 "no such link" page); JSON file store `data/links.json`; export pure helpers for tests -- whole backend
- [x] `link-shortener/public/index.html` -- URL form; renders the 3 options, each with a copy button (one click, Clipboard API + fallback); inline invalid-URL message -- whole frontend
- [x] `link-shortener/test/shorten.test.js` -- `node:test` tests: validation, option mix, slug derivation, uniqueness -- proves the I/O matrix edge cases
- [x] `.gitignore` -- add the two `link-shortener/` entries -- keeps data and deps out of git

**Acceptance Criteria:**
- Given the app is running, when I paste a valid long URL and submit, then I see exactly 3 short-link options — 2 slugs + 1 code or 2 codes + 1 slug — and the slugs contain words from the long URL
- Given the 3 options are showing, when I press one of the copy buttons, then that short link is on my clipboard with a single click, no text selection
- Given a created link, when a second browser or person clicks its short URL, then the original page loads
- Given the input `not a link`, when I submit, then I see "that doesn't look like a valid URL" and no link is created

## Implementation Notes

- 2026-12-07 (implementation): created `link-shortener/` (package.json, server.js, public/index.html, test/shorten.test.js) + root `.gitignore` + package-lock.json. Express 4.22.3, zero other dependencies. All plan tasks done; 16 helper tests passed on first run.
- 2026-12-07 (matrix audit): the frozen I/O matrix asserts HTTP behavior (200/400/302/404 + persistence), which helper tests alone do not prove. Fixed with a minimal test seam — `saveStore(store, file = DATA_FILE)` and `createApp(store, file = DATA_FILE)`, both defaulting to the production path — plus `createApp` exported; added `link-shortener/test/routes.test.js` (6 route-level tests, one per matrix row, hermetic: temp file in os.tmpdir, ephemeral port, cleanup in after-hooks; the real `data/` store is never touched). 22/22 tests pass.
- 2026-12-07 (verification): npm install clean; 22/22 tests; live server — POST → 200 with 2 slugs + 1 code, GET short → 302 with Location exactly the original URL, GET unknown → 404, POST "not a link" → 400 + exact message, all 3 options persisted to data/links.json in the documented shape. The browser-level check (paste invalid URL in the UI) could not run — no browser in this environment; the 400 behavior is covered at HTTP level by the route test and manual curl, and the frontend was reviewed in the diff.

## Plan Change Log

## Review Triage Log

- 2026-12-07, quick lens, iteration 0 — "index.html: invalid-URL message not restored; a stale generic error can replace it on the 400 branch" — verdict `medium` (verified against the diff: `errorEl.textContent` is assigned only in the non-400 branch and the catch; after either fires, every later 400 shows the stale generic text instead of the frozen Always-rule string "that doesn't look like a valid URL") — routed **patch**: one-line restore at the top of the submit handler.
- 2026-12-07, quick lens, iteration 0 — "server.js deriveWords: dotless hostnames contribute no words (`slice(0, -1)` drops the only label)" — verdict `low` (verified: `'localhost'.split('.').slice(0, -1)` is `[]`, so `http://localhost/` degrades to 3 codes instead of a `localhost` slug) — **rejected**: the degraded 3-code outcome is sanctioned by the plan's Design Notes and all options remain valid links; the case needs a dotless host AND <3 usable path words (unlikely in everyday use), and the correct fix adds a dot-check branch, which the low-rejection rule excludes.

## Design Notes

- **Store shape** — `data/links.json`: `{ "ab3fz": { "longUrl": "...", "created": "ISO-8601", "kind": "code|slug" } }` — the key is the short name; all 3 options are persisted.
- **Codes** — 5 chars from the unambiguous alphabet `23456789abcdefghijkmnpqrstuvwxyz`; regenerate on collision.
- **Slugs** — words from URL path segments, then hostname labels (drop the TLD and a small stoplist: www, com, org, net, io, co, html, index; drop purely-numeric words), kebab-cased, ≤30 chars. slug A = first 3 words; slug B = the next shifted window; if B is empty or equals A, B = A + "-" + 3 random alphabet chars. If no usable words exist at all (e.g. an IP URL), slug slots fall back to codes — the mix may degenerate to 3 codes but all 3 remain valid links.
- **Mix** — 50/50 pick of [slug, slug, code] or [code, slug, code]; display order shuffled.
- **Validation** — `new URL()` parses, protocol is http/https, hostname non-empty; anything else is an invalid URL.
- **Copy** — `navigator.clipboard.writeText(location.origin + '/' + short)` with an `execCommand('copy')` fallback.
- **Testability** — `server.js` exports the pure helpers (`validateUrl`, `generateOptions`) and only starts listening when run directly.

Example for long URL `https://docs.example.com/guides/getting-started`:
slugs `guides-getting-started`, `getting-started`; code `k7q2m`; copied text `http://localhost:3000/k7q2m`.

## Verification

**Commands:**
- `cd link-shortener && npm install` -- expected: express installs cleanly
- `cd link-shortener && npm test` -- expected: all node:test suites pass
- `cd link-shortener && npm start`, then `curl -s -X POST localhost:3000/api/shorten -H 'content-type: application/json' -d '{"url":"https://example.com/a/b"}'` -- expected: 200 JSON with 3 options
- `curl -sI localhost:3000/<one of the options>` -- expected: 302 with Location = original URL; `curl -sI localhost:3000/nope1` -- expected: 404
- Browser: paste `not a link` and submit -- expected: "that doesn't look like a valid URL", no options shown
