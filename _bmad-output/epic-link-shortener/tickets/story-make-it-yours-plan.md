---
title: 'Make it yours'
type: feature
ticket: 2
created: '2026-12-07'
status: built
baseline_revision: 'e6d78073be709495f4796dab0676aec6ffed5dd0'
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

**Problem:** Today every short link gets an auto-generated name (code or slug). The user must also be able to request their own short name instead of picking an option — and a name that is already used must be rejected, never silently overwriting an existing link.

**Approach:** Extend the one existing endpoint `POST /api/shorten` with an optional `custom` field: valid + free → create a single link under exactly that name (shown alongside the 3 generated options, copyable the same way); taken → rejected with a message and nothing touched. The story 1 flow (no custom name → 3 options) must not change.

## Boundaries & Constraints

**Always:**
- Exact user-facing strings: taken name → "that short name is already taken — please try another"; malformed name → "use 2-30 lowercase letters, numbers, or dashes for that name"; invalid URL keeps "that doesn't look like a valid URL".
- Custom names are normalized (trimmed, lowercased) before validating and storing, so `MyProject` and `myproject` are the same name; allowed pattern is `[a-z0-9][a-z0-9-]{0,28}[a-z0-9]` (starts AND ends with a letter/digit, total 2-30 chars — user renegotiated 2026-12-07: trailing dashes are malformed) and `api` is reserved.
- The taken check is `store[name]` existence, done BEFORE any write; a rejected request leaves the store and the disk file byte-identical.
- Custom links are stored in the same shape with `kind: "custom"`; they redirect through the existing `GET /<short>` path unchanged.
- The story 1 matrix (3 mixed options, invalid URL, 302, 404, duplicates) keeps passing; the existing 22 tests stay green and unchanged.
- Plain `node:http`, no framework, one `server.js`; comments keep the same plain-language style (AGENTS.md).

**Never:**
- No rename/edit of existing links; no overwrite path of any kind.
- No changes to `generateOptions`/`validateUrl` behavior, no new dependencies, no changes to `electron/main.js`.
- No list UI, delete, expiry, or QR — tickets 3-4. No click counters, no accounts.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Custom name free | `POST /api/shorten` `{"url":"https://example.com/x","custom":"myproject"}` | 200 `{longUrl, custom:{short:"myproject", kind:"custom"}}`; persisted in store + disk | No error expected |
| Custom name redirects | `GET /myproject` after the above | 302 with `Location` exactly the original URL | No error expected |
| Custom name taken | second `POST` with a different URL but `"custom":"myproject"` | 409 `{error:"that short name is already taken — please try another"}`; store and disk unchanged; the existing `/myproject` still 302s to ITS original | UI shows the message; options list untouched |
| Custom name malformed | `"custom":"my project!"`, `"a"`, `"a-"`, or `"api"` | 400 `{error:"use 2-30 lowercase letters, numbers, or dashes for that name"}`; nothing created | UI shows the message |
| Case folding | `"MyProject"` requested while `myproject` exists | Same 409 taken behavior as above | Same as taken |
| Regression: no custom | `{"url":"https://…"}` only | Unchanged: 200 with exactly 3 generated options, all persisted | Unchanged |

</frozen-after-approval>

## Code Map

- `link-shortener/server.js` — the change point. `handleShorten` (inside `createServer`) parses the body already; extend it there. Reuse unchanged: `validateUrl`, `generateOptions`, `loadStore`/`saveStore`, `sendJson`, `fail500`, `INVALID_MESSAGE`. Add pure helper `validateCustomName(input)` (trim + lowercase → name, or null) next to the other pure helpers; export it. Store shape unchanged — `kind` gains the value `"custom"`.
- `link-shortener/src/App.vue` — add a second form row (input + button) under the URL form; on success `options.value.unshift(...)` the custom option (badge `custom` renders for free via the existing `kind` span); errors go through the existing `error`/`errorVisible` refs, with the handler's own message restored at submit start (the stale-text lesson applies to BOTH forms). The options list, copy buttons, and redirect links need no changes.
- `link-shortener/test/routes.test.js` — `shorten(base, url)` helper: add optional third arg `custom`; existing 6 tests must not change. Add ~5 tests for the new matrix rows (hermetic pattern as today).
- `link-shortener/test/shorten.test.js` — append `validateCustomName` tests; existing 16 unchanged.
- `link-shortener/electron/main.js` — do NOT touch.
- `AGENTS.md` (root) — stack + beginner-friendly-comment rules govern the code.

## Tasks & Acceptance

**Execution:**
- [x] `link-shortener/server.js` -- add `validateCustomName(input)` pure helper (trim, lowercase, `/^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$/`, not `api`; returns normalized name or null) and export it; in `handleShorten` after URL validation: if body has non-empty string `custom` → validate name (400 malformed message) → `store[name]` exists → 409 taken message, nothing written → else store `{longUrl, created, kind:"custom"}`, `saveStore`, 200 `{longUrl, custom:{short:name, kind:"custom"}}`; no `custom` field → existing 3-option path untouched -- whole backend
- [x] `link-shortener/src/App.vue` -- second form row: custom-name input + "Use that name" button (own `<form>` so Enter works on each row independently); handler POSTs `{url: url.value, custom: name}` to `/api/shorten`; 200 → unshift the custom option into `options` (dedupe by `short`) and clear the custom input; 409/400 → show the server's exact message via the existing error refs; keep the stale-text lesson (each form restores its own message at submit start, hidden until a branch needs it) -- whole frontend
- [x] `link-shortener/test/shorten.test.js` -- append: accepts `myproject`, `my-project-2`; rejects `""`, `"a"` (too short), 31 chars, `"my project"`, `"my_project!"`, `"-lead"`, `"a-"` (trailing dash), `"api"`; normalizes `"MyProject "` → `"myproject"` -- pins the name rules
- [x] `link-shortener/test/routes.test.js` -- extend `shorten()` with optional `custom`; add tests: free name → 200 + persisted `kind:"custom"`; GET /myproject → 302 exact Location; taken → 409 + exact message + store/disk unchanged + original still 302s to its own URL; malformed → 400 + exact message + nothing created; `MyProject` vs existing `myproject` → 409 -- proves the I/O matrix
- [x] Verification cleanup per plan below; commit local only -- hygiene

**Acceptance Criteria:**
- Given the 3 options are showing, when the user types a free name (e.g. `myproject`) and requests it, then a fourth option appears at the top of the list with exactly `http://localhost:3000/myproject`, badge `custom`, one-click copy like the others.
- Given a link exists under `myproject`, when another URL requests `myproject` (any capitalization), then the exact taken message shows, no link is created under that name, the existing link still redirects to its own original, and the 3 options stay on screen untouched.
- Given a malformed name, when requested, then the exact malformed message shows and nothing is created.
- Given no custom name is used, when a URL is shortened, then the story 1 behavior is identical: exactly 3 generated options, all persisted.

## Implementation Notes

- 2026-12-07: matrix audit found the frozen regex (accepted trailing dashes) contradicted the frozen matrix row (`"a-"` → 400). User renegotiated: trailing dashes are malformed. Frozen Always line amended to `[a-z0-9][a-z0-9-]{0,28}[a-z0-9]`; fix sent back to the implementer (regex + comment + `"a-"` reject case).
## Plan Change Log

## Review Triage Log

- Verdicts: high 0 · medium 2 · low 1 · false 0 · maybe-false 0 (quick lens, pass 1)
- medium | patch | `server.js handleShorten` — whitespace-only `custom` string passes `parsed.custom.trim()` truthiness check, skips custom mode and runs the 3-option write path: click on empty name field persists 3 junk links and the UI shows GENERIC_ERROR. Verified: line 534 condition; 200-with-`options` hits the `!data.custom` guard. Action: route ANY string `custom` to custom mode so blank → 400 malformed message; tests added.
- medium | patch | `server.js` — plain-object store means `store[name]` (line 555) and `store[short]` (line 599) see inherited `Object.prototype` props: valid free name `constructor` gets a false 409 (violates frozen "Custom name free" row); `GET /constructor` 500s instead of 404 (pre-existing GET side, now reachable via user-chosen names). Verified: `JSON.parse('{}')` store — `store['constructor']` truthy, `Object.hasOwn` false. Action: `Object.hasOwn` at both lookups; tests added.
- low | rejected | `server.js handleShorten` — on `saveStore` throw (disk full/read-only) the in-memory `store[name]` stays set → phantom 409 until restart. Real but only reachable under disk failure (not everyday use), the identical pattern shipped accepted in story 1's 3-option path, and the fix adds a rollback branch (more than a direct correction) — rejected per the low-finding rule.
## Design Notes

- One endpoint, two modes: `POST /api/shorten` with optional `custom` — the body is already parsed there, and one route keeps the beginner-readable single-path server. A separate `/api/custom` endpoint was rejected as extra wiring for identical work.
- Status codes: 409 Conflict = taken (the resource exists), 400 = malformed name or invalid URL. The UI just displays the server's `error` string for any non-200, so the exact strings live in one place (the server) plus the stale-text guard in the UI.
- `kind: "custom"` is additive: story 3's list and story 4's expiry will see custom links for free — no parallel storage.
- The taken check is a single `store[name]` read before any mutation; the rejected path never calls `saveStore`, which is what "never overwrites" means concretely, and the route test asserts disk stays byte-identical.
- UI flow matches the story's Given: shorten first (options showing), then optionally name it. The custom form reuses whatever is in the URL input, so the server still re-validates the URL there (invalid URL + custom → the URL message wins, URL is checked first).
- Comment style for new code matches the plain-language pass already in `server.js`/`App.vue` (why, with a small example, not what).

## Verification

**Commands:**
- `cd link-shortener && npm test` -- expected: all tests pass (existing 22 + new custom-name tests, roughly 29; 0 fail, 0 skipped)
- `cd link-shortener && npm run build` -- expected: Vite build succeeds
- Live check (background `node server.js` + a `npm run build` first, then curl, then stop + clean `data/` and `dist/`):
  - `POST /api/shorten` `{"url":"https://example.com/some/path","custom":"myproject"}` -- expected: 200 with `custom.short == "myproject"`, persisted in `data/links.json` with `kind:"custom"`
  - `curl -sI localhost:3000/myproject` -- expected: 302, `Location` exactly the original URL
  - repeat the same `custom` with a different URL -- expected: 409 + exact taken message, store still has the first entry unchanged, `GET /myproject` still 302s to the FIRST original
  - `POST` `"custom":"my project!"` -- expected: 400 + exact malformed message
  - `POST {"url":"https://example.com/only"}` (no custom) -- expected: unchanged 200 with 3 generated options

**Manual checks (if no CLI):**
- The custom-name row in the window (second input + button, fourth option appearing, taken message showing) is inspection-only here — no display in this environment; the user verifies the feel with `npm start`.
