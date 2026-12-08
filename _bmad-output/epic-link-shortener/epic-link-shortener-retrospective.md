---
epic: epic-link-shortener
date: 2026-12-08
verdict: accepted-with-open-items
criteria: declared
headless: false
---

# Epic Retrospective — Link Shortener

Working artifact of `bmad-retrospective`: phases fill this as they complete; the frontmatter `verdict` is finalized in Phase 4.

## Epic summary

**Epic:** [epic-link-shortener](epic-link-shortener.md) — v1 link shortener: 3-option shorten, one-click copy, redirect, custom names, list + delete, expiry, QR. Requirements R1–R7 with `Done when` present → **criteria: declared** (Phase 4 grades against them; not profiled).

**Tickets (build order):** 1 [Shorten & share], 2 [Make it yours], 3 [Manage your links], 4 [Timebox & go paper] — all four `done` (marked 2026-12-08 after the user's R7 pass; none left at `built`, `pending_tickets` empty). The user explicitly accepted the app after running the "use it for real" pass on their machine with their phone.

**Plan → range map** (each plan's recorded `baseline_revision` → next baseline; all verified on HEAD's first-parent history, ordering confirmed with `git merge-base`; no recovery was needed):

| Plan | Range | Commits |
|---|---|---|
| [story-shorten-share-plan.md](tickets/story-shorten-share-plan.md) | `275e44f..e6d7807` | 2 |
| [story-make-it-yours-plan.md](tickets/story-make-it-yours-plan.md) | `e6d7807..7e9f8c9` | 2 |
| [story-manage-your-links-plan.md](tickets/story-manage-your-links-plan.md) | `7e9f8c9..ef2690b` | 2 |
| [plan-save-on-copy.md](plan-save-on-copy.md) (no ticket — user product decision 2026-12-07) | `ef2690b..5dd246c` | 4 |
| [story-timebox-go-paper-plan.md](tickets/story-timebox-go-paper-plan.md) | `5dd246c..90153c5` (HEAD) — **inferred** end | 3 (incl. two bookkeeping-only commits: mark-done + epic close) |

13 commits total, **0 merges**, no binary revisions — a fully linear history. Volume concentrates in `server.js` (grows every range), `src/App.vue`, and `test/routes.test.js` (12 → 34 route tests across the epic).

**Evidence inventory:**

- Epic file — read in full ✓ (spec + Notes carry the stack and create-on-commitment decisions)
- Story files 1–4 — read in full ✓
- Plans 1–4 + save-on-copy — read in full ✓; all five went through a `quick` review; every Review Triage Log, Plan Change Log, and Implementation Notes present; no review loopbacks ever exceeded pass 1 (`review_loop_iteration: 0` on all)
- Diff ranges — derived and measured with `git_evidence.py` per range ✓
- Run folders — none in the epic folder; the `prd-epic-link-shortener/` companion was read in full ✓ (its FR-1..FR-10 + rules + slice map are the spec's origin)
- Previous retrospective — **none** (first epic in this tree) → Phase 4 follow-through is N/A
- Session logs — the running assistant session covered the story-1 rebuild through story 4 and the save-on-copy change; the *original* Express story-1 build predates it and its session log was not kept (**gap recorded**: process lessons for that build rest on the plan's triage log alone)
- User weighting — offered 2026-12-08; the user named no concerns ("nothing to be weighted…go")

## Findings

Phase 2 ran three review lenses (adversarial, edge-case hunter, verification gap) over the whole-epic code diff (`275e44f..HEAD`, code only — docs and lockfile narrowed out) plus one consolidated aggregate-views pass (architecture delta, duplication map, size growth, pattern divergence, spec reconciliation — narrowed to a single pass given the 3-file codebase; scope recorded there). Every claim below was checked against the code; four were also reproduced live against a running server. Cross-lens corroboration is noted where two lenses found the same thing independently.

### Real defects

1. **A URL with non-Latin-1 characters breaks its own link forever — FIXED during the retro (AI-1, `8516b29`)** — `validateUrl` parses input with `new URL()` but the handlers store the raw trimmed string ([server.js](../../link-shortener/server.js) `handleShorten` l.704; `handleSaveLink` likewise), and the redirect writes it raw into the `Location` header (`handleGet` l.990). `res.writeHead` rejects non-Latin-1 bytes, so every visit to such a link answers 500 forever. **Reproduced live**: saving `https://example.com/日本語` returns 200, then `GET` → 500 (the router's `fail500` catch keeps the process alive). Verification-gap lens adds that this catch is the *only* crash guard in the router and **no test exercises it** — the file's own comment calls this exact case "a real case this catches". Fix is small: store the normalized `url.href`. (adversarial + verification-gap; live-confirmed; the shipped fix took the even safer shape — percent-encode only the response header via a new `locationHeader` helper, stored bytes untouched, plus a route test)
2. **The proposal generator does not know the reserved name `api` — FIXED during the retro (AI-2, `8516b29`)** — story 1's `generateOptions` (server.js l.243–277) only avoids *stored* names; story 2's `validateCustomName` reserves `api` (l.104); the save-on-copy redesign then routed every proposal through that validator. A URL like `https://api.com/` derives the word `api` — **reproduced deterministically: 273/500 generated sets contain `api`**, and Copy on that option can never save (always 400). A textbook cross-ticket seam: each ticket was individually correct. (adversarial + verification-gap; live-confirmed)
3. **The store value-guard invariant exists in five shapes and is not actually uniform** — `handleSetExpiry` hard-guards non-object entries (l.901, story-4 patch), but the taken-checks (l.725, 787) use bare truthiness, `handleGet` truthy-guards then reads `.longUrl` (l.969–990), `handleDeleteLink` has no value guard at all (l.849–851), and `handleListLinks` filters on truthiness (l.821). **Reproduced live** with a hand-edited `{ "junk-str": "oops" }`: `GET /junk-str` → 500 (not the 404 the comments promise), `DELETE` → 500, the list returns a phantom row (`longUrl` undefined — UI shows "Invalid Date"), and the name reports 409 "taken" forever. The comment at l.721 claims "the same one the other store lookups use" — the comment is the claim that fails. [deferred-work.md](deferred-work.md) records the delete site but understates it: it says the tombstone assignment "silently no-ops" while answering 200; live shows it **throws → 500**. No test ever seeds a non-object store entry. One shared `isLiveEntry` predicate at the five sites resolves this. The retro corrected the [deferred-work.md](deferred-work.md) description and rolled all five sites into one action item (AI-4). (adversarial + edge-case + verification-gap + aggregate §2/§4; live-confirmed)
4. **Two process-protection guards have zero test coverage** — the router's `fail500` catch (see #1) and the malformed-percent-encoding 400 (`decodeURIComponent` try/catch, server.js l.1007–1013). Delete either and a single junk request (reachable from any LAN device — the server binds `0.0.0.0`) becomes an uncaught exception that kills Electron. The suite stays green either way. (verification-gap #1/#2)
5. **`GET /api/info`'s test asserts nothing when the machine has no LAN IPv4** — the shape assertions sit inside `if (body.base !== null)` ([routes.test.js](../../link-shortener/test/routes.test.js) l.969–1005); `lanIp` is not exported, so no test can pin it. Regressions the test exists to prevent (hardcoded port 3000, IPv6/internal addresses) pass on the wrong-shaped network. (verification-gap #5)
6. **The expiry day round-trip join is pinned nowhere** — server stores local end-of-day; `dayInputValue` (App.vue l.90–96) reconstructs the picked day from local parts; Set re-posts it. Rewriting it to the tempting `iso.slice(0, 10)` passes all 52 tests yet shifts every expiry one day for users west of UTC. The regression its own comment warns about. (verification-gap #6)

### Design tensions (decisions, not bugs)

7. **The management API is open to the whole LAN, unauthenticated** — both entries bind `0.0.0.0` (server.js l.1079, [electron/main.js](../../link-shortener/electron/main.js) l.39) and no handler checks the client address: any device on the Wi-Fi can list the full private link history, delete links, or squat names. The QR ticket deliberately made the LAN a first-class surface; every ticket before it assumed localhost. On a dorm/office network this is a real exposure. (adversarial #10; inspection — both listen calls read)
8. **A corrupt `expires` value fails *open*** — a non-parsable expiry keeps redirecting (`handleGet` l.976: `Date.now() > NaN` is false). **Reproduced live** (seeded `"someday"` → 302). The code comment states this is deliberate — "keeps redirecting, which beats a crashed request" — but the epic's C2 says an expired link must never reach the original. Hand-edit-only reach; it is a recorded trade now, contested by the adversarial lens. (adversarial #4; live-confirmed, with correction — my first probe used `"Jan 15"`, which `Date.parse` *accepts*, and answered 410 correctly)
9. **Deleted names are reusable, but QR codes make old links physical** — "a deleted name is free again" is decided, tested behavior (story-3 decision 2026-12-07), yet ticket 4 turns links into printed paper: anyone holding an old QR can be silently pointed at a different destination once the name is reused. The decision stands; the tension it now creates is worth recording. (adversarial #8)
10. **Save-on-copy seams verified sound but untested** — expiry × tombstone × name-reuse compose into one entry shape no test pins (swapping two branch lines would keep the suite green; adversarial #9); Copy-committing an already-expired name reports "Copied!" (adversarial #12); `loadLinks` re-seeds a typed-but-uncommitted expiry draft (raised by two lenses here — already reviewed and *rejected* in the story-4 triage as "the loss is re-picking a date"; this retro re-confirms the rejection is defensible but notes the corroboration).

### Consolidation candidates (duplication the per-ticket views could not see)

11. **Five acceptance-criteria strings exist in triplicate** — server.js constants (l.354–369), App.vue mirrors (l.53–57), and a *third copy in the tests* (routes.test.js l.11–14, 753). The tests certify their own copies, not the server's strings: pure drift ships green. Nothing imports between the files; "change together" comments are the only sync. (adversarial #7 + aggregate §2)
12. **The "live entry" guard is five hand-rolled shapes** (see #3), **the HTML page builder three** (`notFoundPage`/`gonePage`/`expiredPage`, l.401–499, byte-identical escape closure + style block; story 3 copied once, story 4 copied twice), and **the fetch-ladder error handler five times in App.vue** (`submit`/`submitCustom`/`removeLink`/`setExpiry`/`saveOption`) with three documented divergences — `submit` alone ignores the server's error message (l.182–187), surviving a prior triage precedent. (aggregate §2/§4 + adversarial #6)
13. **`vue` and `qrcode` sit in runtime `dependencies`** ([package.json](../../link-shortener/package.json)) although only the Vite *build* consumes them and the server stays dependency-free — packaging steps would ship them twice. Move to `devDependencies`. (adversarial #13; inspection; FIXED during the retro — AI-3, `dependencies` is now empty)

### Spec-to-implementation reconciliation

14. **Stale spec text, superseded by your 2026-12-07 decision, never amended**: the story-1 plan's frozen block still says "all 3 persisted" (l.31, 46, 51); the story-2 plan's regression row says the same (l.50); package.json's description still pre-dates save-on-copy. The epic Notes carry the decision, so the tree is *navigable*, but a future reader of story 1's plan alone gets the wrong product. (aggregate §5)
15. **Clean or decision-sanctioned** (recorded so later runs stop re-flagging): R1 "pick one" → "copy one" (epic Notes decision); R3 trailing-dash + blank-custom rules (renegotiated, recorded in story-2 plan); R5 expiry set only from list rows + end-of-day semantics (story-4 frozen decision); `GET /api/info` is behavior beyond all requirement text but inside the approved story-4 plan; `kind` rides on list rows beyond spec, used by the UI badge; C1 idempotent save is decision-recorded. R2/R4/R6/R7 reconciled clean.

### Architecture & size (aggregate, checked clean)

- Dependency graph is a strict star around `server.js`; **no cycles**; the Electron IPC surface is deliberately empty (`nodeIntegration: false`, no preload); the process boundary was frozen in story 1 and never crossed by a later range. `electron/main.js` churned in story 1 only.
- `server.js` is 1,096 lines / `App.vue` 575 after five ranges of purely additive growth — but both are **decided** shapes (story-1 Design Notes "the plain-Node server stays in one file"; story-4 frozen Never). High churn flagged them for inspection; inspection found legitimate structure (clear sections, one responsibility slice per ticket). Not god-classes by this retro's judgment; recorded so the judgment is on file.
- Test suite grew 12 → 52, with byte-identical-disk assertions on every rejection path — a strong, uniform habit established in story 2 and kept by every later ticket.

### Process patterns (from the five plans' triage logs)

- **The store value-guard was eroded and re-patched twice mid-epic** (story 3 `handleShorten`, story 4 `handleSetExpiry`) and remains inconsistent at three sites (#3) — the strongest systemic signal: an invariant that lives in comments and human memory, not in a helper or a test.
- **Four comments that asserted false things were caught and fixed by review**, never by tests (aggregate §4 lists all four with commits).
- **Two plan Code-Map-vs-code mismatches** (save-on-copy `lastLongUrl`, story 4 `expires ?? null`) — both times the code was right and the plan was corrected; plan Code Maps drift and the review lens is currently the catch mechanism.
- **Zero review loopbacks ever exceeded pass 1** across five builds; no high finding in any pass; the single medium (story-2 blank custom) was fixed in-flight.

## Behavior verification

One combined end-to-end smoke of the final flows against the shipped code at HEAD (`90153c5`), plus deterministic unit probes. Safety procedure: `data/links.json` backed up (md5 `5341eff6…` — differs from earlier runs' baseline because the user's own R7 pass created/removed links since; preserved untouched), servers on ports 3107/3108 (never 3000), killed by pid, file restored with **md5 match — byte-identical**.

Happy path, 19/19 PASS: shorten answers 3 proposals **and persists nothing** → Copy commits exactly one → listed with `{short, longUrl, created, kind}` → 302 to the original → invalid URL 400 with exact wording → custom saves immediately → taken 409 exact → malformed 400 exact → expiry set 200 local end-of-day ISO → past expiry 410 "this link has expired" (original hidden) → clear → live again → delete → 410 "this link is no longer active" → deleted name free → unknown short 404 → `/api/info` base on the live port. Plus 52/52 unit tests green (verified this session after the story-4 patches; HEAD code unchanged since).

Live probes (each claim from Phase 2, judged against reality): unicode redirect → **500 confirmed** (#1); `api.com` generator → **"api" in 273/500 runs confirmed** (#2); string store entry → GET 500, DELETE 500, phantom row, name held 409 **all confirmed** (#3); expiry guard on junk → 404 as patched; null entry skipped by list; true-NaN expiry → 302 **fails open, as the code comment documents** (#8 — with the probe correction recorded: `Date.parse("Jan 15")` is valid, 410 was right).

Not run (out of a script's reach, and covered by the user's R7 pass 2026-12-08): real phone QR scan, clipboard under Electron, multi-LAN-device behavior.

## Previous-retro follow-through

There is no previous retrospective file — this is the first epic in this ticket tree (checked 2026-12-08: no `*-retrospective.md` anywhere under `_bmad-output/` before this run). Nothing to follow through on; the absence is the first-epic fact, not a missing file.

## Action items

Each finding routed with two dispositions: what happens to this instance, and what would prevent the next one. User decisions taken live 2026-12-08; every sub-agent claim was re-checked (by reading the code and probing live servers) before routing, and one adversarial claim was corrected in the process (finding 8: the fail-open is documented and deliberate, not a hidden bug).

**Done during the retro** (user directed "fix them now"; remediation commit `8516b29`, tests 52 → 54, live-reverified 0/500 and 302):

- **AI-1** — unicode URLs no longer break their own links: `locationHeader` percent-encodes the redirect header only when the URL exceeds latin-1 (finding 1). Owner: done. *Prevention:* the redirect is the one response not routed through the shared `send` helper — consolidation (AI-6) would give it the same guards automatically.
- **AI-2** — the generator dodges the reserved name `api` (`used.add(RESERVED_NAME)` + a property test that every proposal passes `validateCustomName`) (finding 2). Owner: done. *Prevention:* when a later ticket adds a rule to validators (reserved names, formats), sweep every producer that feeds them — story sizing notes should list the validators a change touches.
- **AI-3** — `vue` + `qrcode` moved to `devDependencies`; runtime `dependencies` is now mechanically empty, protecting the "dependency-free server" invariant (finding 13). Owner: done. *Prevention:* the empty `dependencies` block is now the gate — anything added there is visibly a decision.

**Deferred — recommend one small hardening story** (each item already carries enough evidence to start without re-investigation):

- **AI-4** — one shared `isLiveEntry(value)` predicate at all five store-lookup sites (`handleGet`, both taken-checks, `handleListLinks`, `handleDeleteLink`) + route tests that seed `{ "junk": "oops", "gone": null }` — closes finding 3 and the corrected [deferred-work.md](deferred-work.md) item in one pass. *Prevention:* the value-guard invariant was re-patched twice mid-epic because it lives in comments; a helper + junk-seed tests make it structural.
- **AI-5** — tests pinning the guards that protect the process: force a `fail500` answer and assert the server answers the *next* request; malformed percent-encoding → 400; export `lanIp` (the file's established injection idiom) and unit-test its two branches; pin the `dayInputValue` ↔ server end-of-day round trip under a negative-offset TZ (findings 4–6). *Prevention:* when review calls a comment "a real case this catches", that case deserves a test in the same commit.
- **AI-6** — de-duplicate the triplicated strings: export the server's message constants, import them in the tests (which today certify *their own copies*), and add one sync check against App.vue's mirror (finding 11). *Prevention:* a test that re-types the string it asserts cannot detect drift — assert against the source of truth.
- **AI-7** (optional cleanup) — the three copy-pasted HTML page builders → one `statusPage()`; the five App.vue fetch ladders → one request helper with the stale-text pattern (finding 12). *Prevention:* third copy is the trigger — a "copy it once more, extract it" convention.

**Spec reconciliation** (proposed here; the human applies via `bmad-agent-po` — uncertain interpretations are never auto-written into tickets):

- **AI-8** — amend the superseded spec text with dated notes: story-1 plan's frozen block still says "all 3 persisted" (l.31/46/51), story-2 plan's regression row says "all persisted" (l.50), and package.json's description still pre-dates save-on-copy (finding 14). Evidence attached: epic Notes decision 2026-12-07; commits `13722ed`..`5dd246c`; ADR-0002.

**Accepted as-is** (recorded so later retros stop re-flagging):

- LAN-exposed management API on the home network — the user's explicit call 2026-12-08; recorded as [ADR-0003](../../link-shortener/docs/decisions/adr-0003-lan-bind-for-qr.md) with the revisit trigger (shared networks) and the known fix (finding 7).
- Corrupt-`expires` fail-open — a documented, deliberate trade at `handleGet`; hand-edit-only reach (finding 8).
- Typed-but-uncommitted expiry draft refreshed by `loadLinks` — story-4 triage rejected it ("the loss is re-picking a date"); this retro weighed the fresh corroboration and upholds the rejection (finding 10, third item).
- Deleted names become reusable despite printed QR codes — decided, tested behavior since 2026-12-07; the QR-era tension is now recorded (finding 9).
- `server.js` at 1,096 lines as one file — decided shape (story-1 Design Notes; story-4 frozen Never); the retro inspected the structure and concurs it is organized, not a god-class.

**Process lessons** (the "prevent the next one" summary for the next epic): invariants belong in helpers + tests, never in "change them together" comments; behavior that redefines an earlier ticket's rule needs a producer/consumer sweep; plan Code Maps drift and the review lens is the current catch — consider a plan-vs-code check in the build step; tests must import strings, not retype them.

## Decision records

Three ADRs proposed at Phase 4 and **approved by the user 2026-12-08**; all three written as one-paragraph records beside the code:

- [ADR-0001 — Stack: Electron + Vue 3, plain `node:http` server, JSON file store](../../link-shortener/docs/decisions/adr-0001-stack-electron-vue-plain-node.md) (epic Notes 2026-12-07; rebuild `ef4b7c4`) — written.
- [ADR-0002 — Create-on-commitment: Copy saves, options are proposals](../../link-shortener/docs/decisions/adr-0002-create-on-commitment.md) (epic Notes 2026-12-07; `13722ed`..`5dd246c`) — written.
- [ADR-0003 — QR needs LAN reach: bind all interfaces; LAN management surface accepted](../../link-shortener/docs/decisions/adr-0003-lan-bind-for-qr.md) (story-4 frozen decision; `a65ce97`; user acceptance 2026-12-08) — written.

No other plan-decision passed the hard-to-reverse + surprising + unrecorded test: the expiry semantics and per-row date controls are fully recorded in the story-4 plan's frozen block; the tombstone and free-name rules in story-3's plan and epic Notes.

## Acceptance verdict

**Accepted-with-open-items** — criteria: **declared**.

*Completeness check:* `tickets.py status epic-link-shortener` → all four tickets `status: done`, `state: done`, `pending_tickets` empty (verified this run) — so the machine verdict cannot be rejected on completeness, and the human acceptance decision (2026-12-08, epic Notes) stands.

*Criteria graded against the epic's own Requirements and `Done when`:*

| Criterion | Evidence | Result |
|---|---|---|
| R1 three mixed options, one-click copy, redirect | smoke: 3 proposals, nothing persisted, Copy commits, 302 exact location | met |
| R2 invalid URL exact message, nothing created | smoke 400 exact; plain shorten writes nothing | met |
| R3 custom name; taken never overwrites | smoke 200/409 exact + byte-identical-disk proofs in suite | met |
| R4 list + delete + "no longer active" | smoke 410 exact wording | met |
| R5 expiry date, "this link has expired" | smoke end-of-day ISO, 410 exact, clear restores | met |
| R6 scannable QR | user scanned a real QR on their phone, 2026-12-08 (epic Notes) | met |
| R7 use it for real | user ran the full pass on their machine and accepted | met |
| `Done when` both lines | the table above + the R7 pass | met |

*Why not clean `accepted`:* named findings remain open and tracked — AI-4 (guard-class hardening incl. the corrected deferred-work item), AI-5 (four process-guard test gaps), AI-6/AI-7 (drift-prone duplication), AI-8 (stale spec text). None blocks the "Done when" — every defect found lives outside the criteria's happy paths (corrupt/hand-edited data, non-Latin-1 URLs now fixed, environment-dependent tests, duplication) — and the two defects that lived inside normal usage (findings 1–2) were fixed, tested, and re-verified during this retro. The user has separately accepted the app itself (2026-12-08); this verdict grades the epic against its declared criteria and agrees, with the open items above on the record.

## Open questions

None blocking. One for the user's judgment if the app's life changes: the moment this runs on any shared network, execute ADR-0003's revisit (pin `/api/links*` and `/api/shorten` to loopback) — today's acceptance is explicitly home-network-scoped.
