---
title: 'Timebox & go paper'
type: feature
ticket: 4
created: '2026-12-08'
status: built
baseline_revision: '5dd246c1982487d604ab40fc100fbbdaf4647e88'
route: full
route_source: auto
risk: low
review: 'quick'
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context: [AGENTS.md]
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Links live forever and only travel as typed text. The user needs a link that stops working on a chosen date (R5) and any link to produce a scannable QR code (R6); then the epic's "use it for real" pass (R7) closes the story.

**Approach:** Each stored link gains an optional `expires` timestamp set from a date picker on its "Your links" row; a past its expiry shows a dedicated "this link has expired" page instead of redirecting. QR codes render in the browser from the link's home-network URL (the server tells the UI its LAN base, so a phone on the same Wi-Fi can open what it scans). The shorten → copy → redirect flow stays exactly as is.

## Boundaries & Constraints

**Always:**
- The expiry date means the END of that day (the computer's local time) — the link still works all through the day you pick. Setting a past date expires it immediately; clearing the date makes it live again.
- A past-expiry link shows the EXACT wording "this link has expired" and NEVER redirects to the original (epic C2), answered like the deleted page (status 410).
- A future-expiry link, a no-expiry link, and every story 1–3 flow behave exactly as before; all 44 existing tests stay green and unchanged.
- The QR code encodes the address a phone can actually reach: the server's home-network base (its LAN IPv4 + port), falling back to localhost when the machine has no LAN address.
- User decisions 2026-12-08: the QR code renders IN THE BROWSER via one tiny bundled npm library (`qrcode`) — the server never generates images and stays dependency-free; the expiry date is set and cleared ONLY from the "Your links" row — never on the Shorten form.
- Expiry set/clear persists to disk before the answer, mirrors the tombstone write-then-answer pattern, and guards lookups with `Object.hasOwn`.
- Plain-language comments everywhere; server ↔ App.vue exact strings change in lockstep (header contract comment updated).

**Never:**
- No changes to the shorten → copy → redirect flow, list/delete semantics, the 404/410 pages, code/slug/name validation, or `electron/main.js`.
- No expiry at shorten/copy time (the list is where you manage it), no auto-delete of expired links, no recurring/repeating expiry, no click counters, no accounts.
- No internet hosting, no external QR web service (the app works offline).
- No new server-side dependencies; the plain `node:http` one-file server stays.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Set expiry | `POST /api/links/<live>/expiry` `{"expires":"2030-01-15"}` | 200 `{expiry:<short>, expires:<ISO end-of-day>}`; entry + disk updated; `GET /api/links` carries `expires`; link still 302s | — |
| Clear expiry | same with `{"expires":""}` | 200 `{expires:null}`; `expires` gone from entry; link redirects again | — |
| Past expiry date | `{"expires":"2000-01-01"}` then `GET /<short>` | 200 on set; then 410 page with EXACT "this link has expired"; NEVER the original | — |
| Unknown / deleted short | expiry set on tombstone or never-existed name | 404 `{"error":"no such link"}`; nothing changed | UI refreshes list |
| Malformed date | `{"expires":"tomorrow"}` / wrong types | 400 + exact date-message; entry + disk byte-identical | UI shows the message |
| Path guards | `/api/links/a/b/expiry`, `/api/links/constructor/expiry` | 404 `{"error":"no such link"}`; nothing touched | — |
| LAN base | `GET /api/info` | 200 `{base:"http://<lan-ip>:<port>"}` or `{base:null}` when no LAN IPv4 | UI falls back to `location.origin` |
| QR render | QR button on a live row | QR image shows inline, encoding `<base>/<short>` | — |
| Regression | list/delete/shorten/copy/custom/404/410 | unchanged | unchanged |

</frozen-after-approval>

## Code Map

- `link-shortener/server.js` — the change point. Near `GONE_MESSAGE` (l.347) add `EXPIRED_MESSAGE = 'this link has expired'` and `EXPIRY_MESSAGE = 'that does not look like a date — use YYYY-MM-DD, e.g. 2030-01-15'` (exact, lockstep with the UI); model a new `expiredPage(short)` on `gonePage` (l.411, same escape + styles). `handleGet` (l.782): between the tombstone branch and the redirect, `entry && entry.expires && Date.now() > Date.parse(entry.expires)` → 410 `expiredPage`. New `handleSetExpiry(req, res, pathname)`: slice `/api/links/` … `/expiry`, single-segment + `Object.hasOwn` + live-entry guard → 404 `NO_SUCH_LINK_MESSAGE`; `readJsonBody` then `expires` must be `''` (clear: `delete entry.expires`) or `YYYY-MM-DD` matching a strict regex AND a real date (`new Date(y, m-1, d, 23, 59, 59, 999)` valid parts check) → local end-of-day ISO stored in `entry.expires`, else 400; `saveStore` before 200 `{expiry, expires}`. `handleListLinks` (l.738): include `expires` only on rows that have one (conditional spread) — rows without expiry keep story 3's exact key set, which frozen tests pin. New `handleInfo`: `{base}` from `os.networkInterfaces()` first non-internal IPv4 (helper `lanIp()`, plain-language comment) + `server.address().port`; null when none. Router (l.818): `POST` branch for the expiry route beside the existing `/api/links` line (before `handleGet`); `GET /api/info` beside `GET /api/links`; 405 allow list unchanged (POST/GET covered). Store-shape comment (l.286) gains the optional `expires` + note. `require('os')` joins the imports.
- `link-shortener/src/App.vue` — header contract comment += expiry + info routes. `loadLinks` maps `expires` (show `expires <toLocaleDateString>` / `expired` when past). Per row: `<input type="date">` + Set/Clear buttons → `setExpiry(link)` posting the expiry route (stale-text lesson pattern as `removeLink`; 404 → just `loadLinks()`). QR: `import QRCode from 'qrcode'`; on mount fetch `/api/info` once into `base`; `showQr(link)` renders `QRCode.toDataURL((base ?? location.origin) + '/' + link.short)` inline under the row (toggle same row hides). New server strings mirrored (lockstep).
- `link-shortener/package.json` — add the `qrcode` library to `dependencies`; npm install + lockfile.
- `link-shortener/test/routes.test.js` — matrix tests below; the 44 existing tests must stay UNCHANGED.
- `link-shortener/electron/main.js` — do NOT touch.
- `AGENTS.md` (root) — stack + plain-language-comment rules.

## Tasks & Acceptance

**Execution:**
- [x] `link-shortener/package.json` -- add the `qrcode` dependency; `npm install` -- enables client-side QR
- [x] `link-shortener/server.js` -- `EXPIRED_MESSAGE`/`EXPIRY_MESSAGE`, `expiredPage`, `handleGet` expiry branch, `handleSetExpiry` per matrix, `handleListLinks` carries `expires`, `handleInfo` + `lanIp()` + routes, store-comment + header updates, plain-language comments throughout -- whole backend
- [x] `link-shortener/src/App.vue` -- expiry controls per row + `setExpiry`, QR button + inline QR from `/api/info` base, contract-comment update -- whole frontend
- [x] `link-shortener/test/routes.test.js` -- tests for every matrix row (hermetic pattern; `shorten()` helper exists; malformed-date byte-identical check like the taken-name test) -- proves the I/O matrix
- [x] Verification below; commit local only -- hygiene

**Acceptance Criteria:**
- Given a link with a future expiry, when it is clicked, then the original page loads as before; given the expiry date has passed (set a past date in a check), when it is clicked, then "this link has expired" shows and the original never loads.
- Given a live link row, when I set then clear its date, then it expires and comes back, on disk and in the list.
- Given any live link, when I press its QR button, then a QR image appears encoding its LAN-reachable URL — scanning it with a phone on the same Wi-Fi opens the short link and lands on the original (the user proves this with `npm start`).
- Given stories 1–3 flows, when used after this change, then all 44 existing tests stay green and behavior is identical.
- R7 "use it for real" stays with the user (needs their phone/friend): the plan hands them a checklist in the final report.

## Implementation Notes

## Plan Change Log

- Triggered by quick-lens finding (pass 1): Code Map said `expires: store[short].expires ?? null` in `handleListLinks`, but that literal form breaks two frozen tests (exact list-row key set, routes.test.js l.408/412) that the frozen block itself pins as UNCHANGED — the plan contradicted itself. Amended: Code Map now specifies conditional inclusion (rows without expiry keep story 3's exact shape). KEEP: the shipped spread form in `handleListLinks`, its comment, and the round-trip tests — the deviation was the correct reading; only the plan text was wrong. Code re-derived from the corrected plan would be identical, so implementation stands (no revert).

## Review Triage Log

- Verdicts: high 0 · medium 0 · low 6 · false 0 · maybe-false 0 + 2 plan-doc findings (quick lens, pass 1)
- low | patch | `App.vue` header contract — the `GET /api/links` line still documents rows as `{short, longUrl, created, kind}` while the server now sometimes emits `expires` and `loadLinks` reads it; violates the frozen lockstep rule. Action: update the row shape comment.
- plan-doc | patch (plan text) | `plan Code Map` vs `server.js handleListLinks` — plan's `?? null` form contradicted the frozen "44 tests UNCHANGED" constraint (exact-key-set tests); shipped code is the correct reading. Action: Code Map corrected + Plan Change Log entry added; code kept (KEEP noted there).
- low | rejected | `App.vue loadLinks` reseeds every row's date draft from the server — a typed-but-uncommitted date on row A is discarded by an unrelated refresh (copy, delete elsewhere). Real, but the loss is re-picking a date, and the fix is dirty-state tracking — new complexity beyond a direct correction; "rows reflect server truth" is a defensible steady state.
- low | patch | `App.vue expiryDraft` — keys of deleted rows linger forever (no cleanup, unlike the `copied` reactive's explicit delete). Cosmetic scale, but the fix is a direct cleanup loop in `loadLinks`. Action: prune.
- low | patch | `server.js handleSetExpiry` — the name-guard 404s return before `readJsonBody`, unlike both sibling POST handlers; Node closes the keep-alive socket when a response ends over an unconsumed body (response itself is delivered). Rare path, but the fix is a plain reorder back to the established handler shape. Action: read the body first, then guard.
- low | patch | `server.js handleSetExpiry` entry guard — `!entry` catches `null` but not a truthy non-object entry from a hand-edited `links.json`; `.expires =` on a string silently no-ops (200 lies) and on an array persists `[]`. The S-3 review made value-guarding store lookups this file's documented invariant; new code eroded it. Action: add the `store[short] &&` guard like `handleShorten`'s.
- deferred (pre-existing) | `handleDeleteLink` shares the non-object-entry hole (`!entry` passes `"junk"`, tombstone assignment no-ops) — predates this change, hand-edit-only reach; recorded in deferred-work.md.
- low | patch | `server.js` l.362 comment — claims the ticket-4 block holds "the LAN base the QR codes are built from"; no such constant exists (the base is computed per request). Misdescribes its code in a file where plain-language comments are the contract. Action: correct the comment.
- rejected | plan-claim finding (routes.test.js has no "QR render" row test). The plan's own Verification scoped QR rendering to browser inspection; no code defect exists, and the checkbox's "matrix rows" are the testable ones. Rule: plan-file findings without a code defect are rejected.

## Design Notes

- Expiry = optional field on the SAME store entry (single source of truth), like `deleted` before it — list, delete, resolver all pick it up for free. Never a second file.
- Why LAN base for QR: story 1's note deferred this to ticket 4. The Electron window sits on `localhost`, but a phone scanning the code must reach the machine — `os.networkInterfaces()` gives the Wi-Fi IP; `server.address().port` the real port (works under any `PORT`). Multiple adapters (VPN/Docker): first non-internal IPv4 wins — right answer for a personal laptop, documented in a comment.
- Past-expiry answers 410 like deleted: both mean "this existed here and is gone" — C2 forbids the redirect either way; the two pages differ in wording, that is what the visitor reads.
- Date input speaks `YYYY-MM-DD` natively; the server re-validates with a strict regex + real-date check (hand-crafted POSTs exist) and converts to end-of-day LOCAL so "the day you pick" survives any timezone math in storage.
- QR renders client-side from the bundled library — the server never generates images; keeps server.js one plain file.

## Verification

**Commands:**
- `cd link-shortener && npm install && npm test` -- expected: all pass (~52: 18 unit + ~34 route; 0 fail, 0 skipped)
- `cd link-shortener && npm run build` -- expected: Vite build succeeds (QR lib bundles into dist)
- Live check (safety procedure: backup `data/links.json` + md5 `2865edaf2d18d9e401ac5b43d750177b`; `npm run build` first; `PORT=3105 node server.js` capturing node's own pid; curl; kill by pid; restore; md5 identical; remove `dist/`):
  - custom shorten a link, `POST /api/links/<s>/expiry {"expires":"2030-01-15"}` -- expected: 200 end-of-day ISO; listed with `expires`; still 302
  - `{"expires":"2000-01-01"}` then `GET /<s>` -- expected: 200 then 410 + exact "this link has expired", never the original
  - `{"expires":""}` -- expected: 200 null; redirects again; `{"expires":"tomorrow"}` -- expected: 400 exact message, disk unchanged
  - `GET /api/info` -- expected: 200 `{"base":"http://<lan-ip>:3105"}` (or null base here)
  - plain shorten + list + delete spot checks -- expected: unchanged

**Manual checks (if no CLI):**
- QR image rendering, date picker feel, and the phone scan are inspection-only here; the user runs the R7 pass with `npm start` (their phone on the home Wi-Fi).
