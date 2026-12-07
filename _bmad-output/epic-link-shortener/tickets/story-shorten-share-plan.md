---
title: 'Shorten & share'
type: feature
ticket: 1
created: '2026-12-07'
status: built
baseline_revision: 275e44f7ae103ea24d22f4b64db425d806870c2b
route: full
route_source: pinned
risk: low
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context: [AGENTS.md]
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The working story-1 build runs on Node + Express + a static HTML page, but the user chose a different stack (decision 2026-12-07, epic Notes + `AGENTS.md`): a desktop app — Vue 3 UI + Electron shell + a small built-in framework-free Node HTTP server that serves the short links while the app runs. Story 1 must be rebuilt on that stack; the Express build is superseded (kept in git history).

**Approach:** Rebuild `link-shortener/` as an Electron app: the main process starts a small plain-Node HTTP server that serves both the built Vue 3 UI and the link API from one local origin. The already-tested link logic (validation, 3 mixed options, codes, slugs, JSON store, 302 redirect) carries over unchanged from the Express build.

## Boundaries & Constraints

**Always:**
- The link logic stays as-is — validation (http/https only), 3 options per shorten (50/50 mix of 2 slugs + 1 code or 2 codes + 1 slug), 5-char codes from the unambiguous alphabet, slugs from URL words (kebab-case, ≤30 chars), JSON file store `data/links.json` shaped `{ "<short>": { longUrl, created, kind } }`. The 16 ported helper tests must pass unchanged.
- Exact user-facing strings: invalid input shows "that doesn't look like a valid URL"; an unknown short shows a "no such link" page.
- Every generated option is persisted as a real link; shortening the same long URL again creates a fresh batch (duplicates allowed, never overwritten).
- No server framework (no Express, no Nuxt); no database; storage is the JSON file only.
- The server serves the UI and the API on the same origin (port 3000) so a second browser and a same-network device reach links with no CORS; the Electron window loads the UI from that same local origin.

**Never:**
- No click counters (out for v1), no user accounts.
- No internet hosting — "a friend on the internet clicks" is out of v1 scope (hosting is a future step).
- No Express, Nuxt, or database; no preload script or node integration in the renderer.
- No list UI, delete, custom short name, expiry, or QR — tickets 2–4.
- No change to code/slug generation behavior beyond what the carried-over tests already pin.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Shorten a valid URL | `POST /api/shorten` `{"url":"https://example.com/a/very/long/path"}` | 200 `{longUrl, options}` — exactly 3 unique options, all 3 persisted to the store | No error expected |
| Invalid URL | `POST /api/shorten` `{"url":"not a link"}` | 400 `{error}` with the exact message; store unchanged, nothing written to disk | 400 body carries the message |
| Empty input | `POST /api/shorten` `{"url":""}` | 400, same exact message, store unchanged | Same as invalid |
| Redirect an existing short | `GET /<short>` for a persisted short | 302 with `Location` exactly the original URL | No error expected |
| Unknown short | `GET /zzzzz` | 404 "no such link" page | No redirect |
| Duplicate long URL | shorten the same URL twice | 200 twice; second batch is 3 new short names; 6 distinct links in the store | No error expected |

</frozen-after-approval>

## Code Map

- `link-shortener/server.js` (current, Express) — carry over verbatim: `ALPHABET`, `CODE_LENGTH`, `SLUG_MAX`, `STOPLIST`, `validateUrl`, `randChars`, `deriveWords`, `clampSlug`, `slugFor`, `incrementCode`, `generateCode`, `generateOptions`, `shuffle`, the store shape + `loadStore`/`saveStore` seam, `INVALID_MESSAGE`, the 404 page. Replace only the Express `createApp` with a `node:http` server.
- `link-shortener/test/shorten.test.js` (current) — 16 helper tests; carry over unchanged (imports `validateUrl`, `generateOptions`, `deriveWords` from `../server.js`).
- `link-shortener/test/routes.test.js` (current) — 6 matrix tests; re-aim `createApp` → `createServer` (same hermetic pattern: ephemeral port, global `fetch`, temp file in `os.tmpdir`, cleanup in after-hooks).
- `link-shortener/public/index.html` (current) — retired; its behavior (form, 3 options, copy buttons, error display) re-implemented in `src/App.vue`, including restoring the exact 400 message at the top of the submit handler (lesson from the Express review: stale text after a failed request).
- `AGENTS.md` (root) — the pinned stack + user-skill notes; governs this build.
- Root `.gitignore` — already ignores `link-shortener/node_modules/` and `link-shortener/data/`; add `link-shortener/dist/`.
- `link-shortener/package.json` + `package-lock.json` (current) — replaced (Express out; `vue`, `electron`, `vite`, `@vitejs/plugin-vue` in).

## Tasks & Acceptance

**Execution:**
- [x] `link-shortener/server.js` -- keep the pure helpers and store verbatim; replace Express with a `node:http` server: `POST /api/shorten` (JSON body → validate → 3 options → persist all → 200, or 400 with the exact message), `GET /:short` (302 with exact `Location`, or 404 "no such link" page), static-serve the built Vue app from `dist/` (index.html + hashed assets, content types, 404 "run npm start first" while `dist/` is missing); export `createServer({ store, file = DATA_FILE })` returning an `http.Server`; keep the `node server.js` standalone entry (port 3000, bind `0.0.0.0`) -- whole backend
- [x] `link-shortener/electron/main.js` -- new: on ready, start the server with the real store; create a `BrowserWindow` (no preload, no node integration) that loads `http://localhost:3000`; close the server on quit; if the port is in use, show an error dialog and quit -- desktop shell
- [x] `link-shortener/package.json` -- replace: `main: electron/main.js`; scripts `start` = `vite build && electron .`, `build` = `vite build`, `test` = `node --test`; dep `vue`; devDeps `electron`, `vite`, `@vitejs/plugin-vue` -- app shell + tooling
- [x] `link-shortener/index.html` + `link-shortener/vite.config.js` -- new: Vite entry loading `/src/main.js`; config with only `@vitejs/plugin-vue` -- build wiring
- [x] `link-shortener/src/main.js` + `link-shortener/src/App.vue` -- new: Vue 3 app (script setup) — URL form (Enter submits); reactive 3-option list (full short link + kind); one-click copy per option (Clipboard API + textarea fallback); 400 shows the exact message (restored at submit start); network failure shows a generic message -- whole frontend
- [x] `link-shortener/test/shorten.test.js` -- port the 16 helper tests unchanged -- logic carries over
- [x] `link-shortener/test/routes.test.js` -- re-aim the 6 matrix tests at `createServer` (hermetic as today) -- proves the I/O matrix
- [x] `link-shortener/public/` -- delete the retired static page; add `link-shortener/dist/` to the root `.gitignore` -- cleanup

**Acceptance Criteria:**
- Given the app is running (`npm start`), when the user pastes a valid long URL and submits, then exactly 3 short-link options appear — a mix of 2 slugs + 1 code or 2 codes + 1 slug, with the slugs relating to the URL.
- Given the 3 options are showing, when the user clicks an option's copy button once, then the short link `http://localhost:3000/<short>` is on the clipboard — no text selection — and the link is displayed in full in the options list, ready to share.
- Given a created short link, when a second browser (or a same-network device) opens it, then the original page loads via the 302 — the recipient types or corrects nothing.
- Given the user pastes a value that is not a valid URL, when they submit, then "that doesn't look like a valid URL" is shown and no link is created.
- Given the Electron window is open, then it shows the same app the server serves (it loads `http://localhost:3000`, not a file URL or a dev server).

## Implementation Notes

- 2026-12-07 (implementation): rebuilt `link-shortener/` on the approved Vue 3 + Electron + plain-Node stack. Express dropped. Pure helpers and the JSON store carried over verbatim (byte-verified against HEAD). `createServer({ store, file })` is a `node:http` server serving the API and the built `dist/` UI from one origin, with request order dist-file → single-segment store lookup → 404, a path-traversal guard, and a 1 MB body cap. New `electron/main.js` (starts the server, `BrowserWindow` → `http://localhost:3000`, port-in-use dialog), Vite wiring (`index.html`, `vite.config.js`), Vue UI (`src/main.js`, `src/App.vue`). `public/` deleted; `link-shortener/dist/` added to root `.gitignore`.
- 2026-12-07 (verification): npm install clean (0 vulnerabilities; the Electron binary needed a postinstall re-run in this display-less environment — on a desktop, plain `npm install` fetches it). 22/22 tests (16 helper + 6 route). Vite build OK (`dist/index.html` + hashed assets). Live server: POST valid → 200 with 3 options (1 slug + 2 codes), all 3 in `data/links.json` in the documented shape; GET short → 302 with `Location` exactly the original URL; GET unknown → 404; POST "not a link" and `""` → 400 + exact message, store unchanged; GET / → 200 serving `dist/index.html`. Electron window not launched (no display in this environment) — `electron/main.js` inspected only, per the plan's Manual checks.
- 2026-12-07 (review patches, quick lens): two `medium` findings fixed. (1) `src/App.vue` — the error is hidden at submit start (text still restored) and shown only in the 400 / generic-error branches, so a valid submit no longer flashes the invalid-URL message during the fetch. (2) `server.js` — unexpected request-pipeline errors now return 500 for that request instead of crashing the process (`fail500` around the request callback and the body-`end` handler; stream-error listener on static reads); live-verified with a non-Latin-1 URL (shorten → 200, redirect → 500, server kept serving) after which full verification re-ran green (22/22, build OK, live checks).

## Plan Change Log

## Review Triage Log

- 2026-12-07, quick lens, iteration 0 — "App.vue submit(): `errorVisible` set true before the fetch, so every submit (including a valid URL) shows 'that doesn't look like a valid URL' while the request is in flight" — verdict `medium` (verified: the text is restored at submit start per the plan, but visibility is also turned on there and only cleared on the 200 path; the reference implementation the Code Map points to kept the element hidden until the 400 branch) — routed **patch**: hide the error at submit start, show it only in the 400 branch.
- 2026-12-07, quick lens, iteration 0 — "server.js: an unhandled throw in the request pipeline crashes the Node process — a 302 with a non-Latin-1 character in longUrl (validateUrl accepts e.g. `https://中文.example.com/`; the raw trimmed input is stored) throws ERR_INVALID_CHAR in writeHead, and a saveStore throw (disk full / read-only) in the body 'end' callback is uncaught" — verdict `medium` (verified: `longUrl` is the raw input, header values above U+00FF throw, neither the 'request' callback nor the 'end' callback has a try/catch; the superseded Express build converted the same throw to a 500 with the process surviving — a regression) — routed **patch**: contain unexpected pipeline errors as a 500 response; the server keeps serving.

## Design Notes

- One origin, two consumers: the server serves the built Vue app (`dist/`) and the API on `http://localhost:3000`. The Electron window loads that URL, so what the window shows is exactly what a second browser sees; a phone on the home Wi‑Fi can open `http://<machine-ip>:3000/<short>` (binding `0.0.0.0`). No CORS anywhere.
- Request order in the server: a file in `dist/` first, then the store lookup (single-segment path), then 404. That keeps hashed asset paths (`/assets/…`) and short names on one server without ambiguity.
- The renderer is a plain web app — no preload script, no Node in the page; it talks to the API with `fetch`. The Clipboard API works on localhost (a secure context).
- `npm start` runs `vite build` before `electron .`; the server tolerates a missing `dist/` (404 "run npm start first"), so `node server.js` and the tests work without a build.
- The UI displays short links with base `http://localhost:3000`. A home-network IP base (needed when a phone scans a QR) is deferred to ticket 4.
- The Electron main process stays tiny (~40 lines): start server → `BrowserWindow` → `loadURL` → close server on quit. Port in use: error dialog + quit (standalone `node server.js`: log + exit 1).
- The plain-Node server stays in one file, mirroring the Express version's structure so the diff stays reviewable: same constants, same helpers, same test seam (`createServer({ store, file })` accepts a temp file; tests use an ephemeral port and never touch `data/`).

## Verification

**Commands:**
- `cd link-shortener && npm install` -- expected: clean install; if the Electron binary download fails in this build environment (no display), retry with `ELECTRON_SKIP_BINARY_DOWNLOAD=1` — server and tests do not need the binary; the user's desktop `npm install` fetches it normally
- `cd link-shortener && npm test` -- expected: 22/22 pass (16 helper + 6 route)
- `cd link-shortener && npm run build` -- expected: Vite build succeeds, `dist/index.html` exists
- Live check (background `node server.js`, then curl, then stop + clean `data/` and `dist/`):
  - `POST /api/shorten` a valid URL -- expected: 200 with 3 options, all 3 in `data/links.json`
  - `GET /<short>` -- expected: 302, `Location` exactly the original URL
  - `GET /unknown` -- expected: 404, body contains "no such link"
  - `POST /api/shorten` `"not a link"` -- expected: 400, exact message
  - `GET /` -- expected: 200, serves `dist/index.html`

**Manual checks (if no CLI):**
- The Electron window itself is inspected, not launched — no display in this build environment. `electron/main.js` is ~40 lines; the "real" open-and-copy feeling is the user's to do on their desktop with `npm start`.
