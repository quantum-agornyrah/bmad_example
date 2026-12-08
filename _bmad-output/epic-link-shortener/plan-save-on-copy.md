---
title: 'Save on copy — shorten creates proposals'
type: feature
ticket: ''
created: '2026-12-07'
status: built
baseline_revision: 'ef2690b137a473c96f4492ea788cf08fc536547d'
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

**Problem:** Clicking Shorten stores all 3 generated options as real links, so "Your links" fills with candidates the user never chose. User decision 2026-12-07 (recorded in the epic Notes): links are created on commitment — the options are proposals; clicking Copy on one is what saves it.

**Approach:** `POST /api/shorten` (no custom) still returns 3 options but stores NOTHING. A new `POST /api/links` endpoint saves exactly one client-proposed link — called when Copy is clicked on an option — and the copy handler refreshes "Your links" after saving. Custom-name requests are unchanged: typing a name is already a commitment, so they still save immediately.

## Boundaries & Constraints

**Always:**
- Plain shorten answers 200 with 3 unique generated options (shape and rules unchanged) and leaves store + disk byte-identical.
- `POST /api/links {"short","longUrl","kind"}` validates all three fields and answers with the EXACT existing strings on failure: invalid URL → "that doesn't look like a valid URL"; malformed name or unknown kind → "use 2-30 lowercase letters, numbers, or dashes for that name"; name live with a DIFFERENT url → 409 "that short name is already taken — please try another".
- Saving is idempotent for the same name + same URL: 200, and the disk file stays byte-identical (no rewrite needed). A tombstoned name is free: the save replaces the stub.
- On 200 the entry is on disk before the answer, listed by `GET /api/links`, and redirects via the unchanged `GET /<short>` path.
- The Copy click is the commitment: saving happens even if the clipboard itself fails (the user still gets "Copy failed" clipboard feedback plus a saved link).
- Custom-name mode keeps saving immediately with `kind: "custom"`.
- The existing 33 untouched tests stay green; the 4 tests pinned to "shorten stores immediately" are renegotiated below, by the user's decision.

**Never:**
- No changes to `generateOptions`/`validateUrl`/`validateCustomName` behavior, list/delete semantics, the 410/404 pages, or `electron/main.js`. No new dependencies. No expiry/QR (ticket 4).
- No auto-pick, favorites, or "keep last batch" features — out of intent.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Shorten stores nothing | `POST /api/shorten {"url":"<valid>"}` | 200 + 3 options; store + disk byte-identical | unchanged |
| Copy saves | `POST /api/links {"short":"abc12","longUrl":"<same url>","kind":"code"}` | 200 `{saved:{short,kind}}`; persisted, listed, 302-redirects | — |
| Copy twice | same body again | 200 again (idempotent); disk byte-identical | — |
| Name taken meanwhile | name live, body has a DIFFERENT longUrl | 409 + exact taken message; nothing changed | UI shows the message via the error refs |
| Tombstoned name | name exists with `deleted:true` | 200; entry replaced fresh; redirect works again | — |
| Malformed save | bad `short` / bad `kind` / invalid `longUrl` | 400 + the exact matching message; nothing stored | UI shows the message |
| Custom unchanged | `POST /api/shorten {url, custom:"free"}` | 200 `{custom}` + persisted immediately (story 2 behavior) | unchanged |
| Regression | list, delete, 410, 404, redirects | unchanged | unchanged |

**Renegotiated existing tests** (user decision supersedes them): `all 3 persisted`, `fresh batch of 3 new options` (asserts 6 keys), `GET an existing short 302` (setup used a plain shorten), `lists every live link newest-first` (batch part) — update to the new semantics; every other test must stay green UNCHANGED.

</frozen-after-approval>

## Code Map

- `link-shortener/server.js` — `handleShorten`: delete the store-write loop + `saveStore` for the no-custom path (options are generated, not stored); extract its body-read (data/end/error + 1 MB cap) into a small `readJsonBody(req)` promise both POST handlers use — KEEP the cap/destroy behavior and the "invalid JSON counts as empty input" behavior identical. New `handleSaveLink`: validate `longUrl` via `validateUrl` (400 INVALID_MESSAGE) → `validateCustomName(short)` (400 CUSTOM_NAME_MESSAGE) → `kind` ∈ `code|slug|custom` (400 CUSTOM_NAME_MESSAGE) → live entry with same longUrl → 200 no write; live with different longUrl → 409; else write entry `{longUrl, created, kind}`, `saveStore`, 200 `{saved:{short,kind}}`. Router: `POST /api/links` branch next to `/api/shorten` (allow list already covers POST). `handleGet`/list/delete untouched.
- `link-shortener/src/App.vue` — each option object carries its OWN `longUrl` (set when the option is built in `submit`/`submitCustom`, from the response's `longUrl`). `copyOption(option)` becomes: `await saveOption(option)` → POST `/api/links` `{short: option.short, longUrl: option.longUrl, kind: option.kind}` (uniform for every option; custom entries hit the idempotent 200) → on 200 run the existing clipboard flow + `loadLinks()`; on 400/409 show the server message via the existing error refs (no clipboard write, no list change). Update the header comment (contract changed: shorten stores nothing).
- `link-shortener/test/routes.test.js` — update the 4 renegotiated tests above; add save-endpoint tests for every matrix row (hermetic pattern, `sleep` helper exists). The 15 other route tests and all 18 shorten tests must stay UNCHANGED and green.
- `link-shortener/electron/main.js` — do NOT touch.
- `AGENTS.md` (root) — stack + plain-language-comment rules.

## Tasks & Acceptance

**Execution:**
- [x] `link-shortener/server.js` -- no-custom path stores nothing; extract `readJsonBody(req)` used by both POST handlers; add `handleSaveLink` per the matrix; route `POST /api/links`; plain-language comments updated (the file header's "three/five kinds" list grows one line) -- whole backend
- [x] `link-shortener/src/App.vue` -- per-option `longUrl` on each option object; `copyOption` saves first then copies then refreshes the list, errors via the existing refs; header contract comment updated -- whole frontend
- [x] `link-shortener/test/routes.test.js` -- update the 4 renegotiated tests; add save matrix tests (shorten-stores-nothing with byte-identical disk check, save → persisted/listed/302, idempotent re-save byte-identical, taken-different-URL 409, tombstone replaced, malformed 400s, custom-unchanged) -- proves the I/O matrix
- [x] Verification cleanup per plan below; commit local only -- hygiene

**Acceptance Criteria:**
- Given a fresh store, when I click Shorten on a valid URL, then I get 3 options AND nothing is stored (the data file and "Your links" are untouched).
- Given options are showing, when I click Copy on one, then it becomes a real link: it appears in "Your links", redirects to the original, and copying still shows "Copied!".
- Given an option, when saving fails because another window took the name for a different URL, then the exact taken message shows and the option is not copied.
- Given custom-name requests and the story 3 list/delete behavior, when used after this change, then they behave exactly as before.

## Implementation Notes

## Plan Change Log

- Built as planned; three small faithful-consequence notes (no frozen-section renegotiation):
  1. `App.vue submit()` dropped its now-stale `loadLinks()` call — plain shorten changes nothing, so the call and its "the new links are in the store" comment would have contradicted the plan's own acceptance criterion ("Your links" untouched). `submitCustom` keeps its refresh (custom still saves immediately).
  2. `App.vue` template hint "Every option is a real link — pick the one you like and copy it." → "Copy the one you like — copying is what saves it…": the old sentence asserted the superseded contract (Design Notes: unpicked options are never stored and 404 after refresh).
  3. The idempotent 200 (same name + same URL) answers `saved.kind` as the STORED entry's kind — the plan fixes only the no-write behavior; echoing the stored kind keeps the answer truthful when a custom entry is re-posted.
- Verification per plan: `npm test` 44/44 pass (18 shorten + 26 routes); `npm run build` OK; live check on PORT=3104 with backup/restore — all 17 checks passed, `data/links.json` md5 identical before/after (2865edaf2d18d9e401ac5b43d750177b), `dist/` removed, server killed by pid.
- Mid-build correction (commit `0a475fa`, flagged by the implementer and confirmed by the facilitator before review): the Code Map originally said "keep `lastLongUrl`, save with the global batch URL" — that design could save a WRONG pair (shorten A → custom-name request for B prepends B's option to the visible batch → Copy one of A's options posted B's URL with A's short). Fix: each option carries its own `longUrl`; `lastLongUrl` dropped. The Code Map above now reflects the shipped design.

## Review Triage Log

- Verdicts: high 0 · medium 0 · low 3 · false 0 · maybe-false 0 + 1 plan-doc finding (quick lens, pass 1)
- plan-doc | patch | `plan-save-on-copy.md` Code Map — mandated "keep `lastLongUrl` / save with the global URL" while the shipped code (fix `0a475fa`) uses per-option `longUrl`; the Code Map shipped inside the review diff contradicted the code and asserted a safety property its own design lacked. No code defect — the code is right. Action: Code Map + task line corrected above, Plan Change Log entry added.
- low | patch | `server.js readJsonBody` doc comment — claims it resolves null for "a JSON value that isn't an object", but a JSON array IS `typeof 'object'` and resolves as the array (both handlers then read `undefined` fields — harmless, identical to old behavior, verified). Comment misdocuments the contract AGENTS.md makes load-bearing for the Node-newcomer owner. Action: correct the comment.
- low | patch | `App.vue saveOption` — a successful save never hides a currently-shown error: stale red 409 text can sit on screen while a later successful Copy shows "Copied!" — contradicts the file's own established pattern (`submit`/`submitCustom`/`removeLink` all restore/hide error text) and `saveOption`'s own "Stale-text lesson" comment. Action: hide the error on the 200 path.
- rejected | same block, secondary — the message-less-400 fallback always picks `CUSTOM_NAME_MESSAGE` though 400 can also be `INVALID_MESSAGE`. Unreachable in practice (the server always sends `body.error` with its 400s; the fallback exists only for a hypothetical broken response) and it replicates the identical accepted fallback pattern in `submitCustom` shipped since story 2. No defect in real flows.
- low | patch | `App.vue` `options` ref comment — justifies per-option `longUrl` with "(both batches may be visible at once)", but `submit()` clears `options` first, so two plain batches can never coexist; the real danger the fix guards is a custom option prepended onto a still-visible plain batch. The field is correct; the comment misstates when the danger exists. Action: correct the comment.

## Design Notes

- The Copy button is the "pick" the PRD's R1 always meant — no new UI concept: same button, same "Copied!" feedback, now with a save call underneath.
- Save validates the client's proposed name with `validateCustomName` (codes and slugs always pass it) — the client could name anything, but the same rules as custom names apply: no taken names (with a different URL), no `api`, no malformed. No new attack surface beyond the existing custom flow.
- Saving happens even when the clipboard fails: the click is the commitment; an unsaved-but-announced link would contradict "links are created on commitment".
- Unpicked options were never stored, so clicking one's anchor after a page refresh honestly shows story 1's 404 "no such link" — options live only in the open window.

## Verification

**Commands:**
- `cd link-shortener && npm test` -- expected: all pass (~44 total: 18 unit + 26 route; 0 fail, 0 skipped)
- `cd link-shortener && npm run build` -- expected: Vite build succeeds
- Live check (safety procedure as before: backup `data/links.json` + md5; `PORT=3104 node server.js` capturing node's own pid; npm run build first; curl; kill by pid; restore; md5 identical; remove `dist/`):
  - `POST /api/shorten {"url":"https://example.com/proposal"}` -- expected: 200 with 3 options AND `data/links.json` md5 unchanged
  - `POST /api/links` with one of those shorts + same url + its kind -- expected: 200 `{saved}`; listed in `/api/links`; `curl -sI` on it → 302 exact Location; re-save → 200, md5 unchanged
  - `POST /api/links` same short, different longUrl -- expected: 409 + exact taken message
  - `POST /api/links {"short":"my project!","longUrl":"<valid>","kind":"code"}` -- expected: 400 + exact malformed message
  - custom shorten + list + delete flow -- expected: unchanged

**Manual checks (if no CLI):**
- Copy-to-clipboard → row appearing in "Your links" is inspection-only here; the user verifies with `npm start`.
