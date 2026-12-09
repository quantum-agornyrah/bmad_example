---
type: epic
title: "Link Shortener"
sources: [_bmad-output/epic-link-shortener/prd-epic-link-shortener/prd-epic-link-shortener.md]
companions: [_bmad-output/epic-link-shortener/prd-epic-link-shortener/prd-epic-link-shortener.md]
after: []
refined: true
risk: low
---

# Link Shortener

## Description

The complete v1 link shortener: paste a long URL and get 3 short-link options (a mix of short codes and readable slugs), pick and share one, and a recipient clicking it lands on the original page — with a list of your links, delete, custom short names, expiry dates, and QR codes. Derived line-for-line from the final prd-epic run.

## Outcome

Anyone sharing a long URL gets a short link that is safe to send and that lands on the original page; a week after ship you know it works by using it for real — a friend clicks, a phone scans a QR, and a deleted or expired link shows its page.

## Requirements

- R1 (FR-1, FR-2, FR-3): paste a long URL → the app offers 3 options at a time — a random mix of short codes and readable slugs (2 slugs + 1 code, or 2 codes + 1 slug); the user picks one and copies it with one click; clicking the short link redirects to the original page.
- R2 (FR-4): a value that is not a valid URL shows "that doesn't look like a valid URL" and no link is created.
- R3 (FR-5, FR-6): the user can request a custom short name instead of the generated options; a taken name is rejected and never overwrites an existing link.
- R4 (FR-7, FR-8): the user can see every link they have created (short URL, original URL, when made) and delete one; clicking a deleted link shows "no longer active".
- R5 (FR-9): the user can set a date a link stops working; after it, clicking shows "this link has expired".
- R6 (FR-10): any link can produce a scannable QR code.
- R7 (Instrumentation): a week after ship, you know it works by using it for real — shorten a real link, have a friend (or a second browser) click it and land on the original, scan a QR code with a phone, delete a link and click it; no dashboards, no metrics.

## Constraints

- C1: shortening the same long URL twice is allowed — a new short link is created; the product never auto-reuses or de-duplicates an existing link.
- C2: expired and deleted links never redirect to the original — they show their dedicated page.

## Done when

- Every R1–R6 is demonstrable end-to-end in the running app (shorten → options → copy → redirect; custom name including taken-name rejection; list + delete; expiry; QR scan).
- The R7 "use it for real" checks pass: a second person or browser lands on the original, a phone scans a QR, a deleted link shows "no longer active", an expired link shows "this link has expired".

## Boundaries

- Out for v1: click counters (explicit non-goal in the PRD).

## References

- prd — _bmad-output/epic-link-shortener/prd-epic-link-shortener/prd-epic-link-shortener.md, journeys, rules, chunky story slice map

## Notes

- Decision: 2026-12-03 — no user accounts in v1; "your links" means the links created in this app instance (single-user).
- Decision: 2026-12-03 — split adopted verbatim from the prd-epic Chunky story slice map (S-1 → S-4); the R7 "use it for real" pass is owned by story 4.
- Decision: 2026-12-03 — build order is 1 → 2 → 3 → 4: story 3 waits on story 2 (both extend the shared link model and resolver story 1 creates), story 4 waits on 3 (its final "use it for real" pass uses delete).
- Decision: 2026-12-03 — risk is low on every ticket: a personal learning build; the worst case is reworking one feature.
- Decision: 2026-12-07 — tech stack, chosen by the user: the app is a desktop application — Vue 3 UI + Electron shell + a small built-in plain-Node HTTP server that serves the short links while the app is running (local machine / home network). No Express, no Nuxt, no database. Story 1's Express build is superseded and rebuilt on this stack. "A friend on the internet clicks the link" is out of v1 scope (hosting is a future step); the R7 pass is read as "a second browser or a same-network device".
- Decision: 2026-12-07 — **links are created on commitment, chosen by the user after using the app**: the 3 generated options are proposals — clicking Shorten creates NOTHING; clicking Copy on an option is what saves that link (it then appears in "Your links"). Unpicked options are never stored and never redirect. A custom short name still saves immediately (typing a name is the commitment). This supersedes story 1's original design choice "all 3 options are stored as real links"; the PRD's FR wording is unchanged (R1's "pick one" now means "copy one").
- Verified: 2026-12-08 — **R7 "use it for real" passed, and the user accepted the app**: they ran it, everything worked, and the QR code scanned and opened as intended (their phone, home network). All four stories marked `done` — the epic is closed. One known edge remains in `deferred-work.md` (delete handler vs hand-edited data files), irrelevant to normal use.
