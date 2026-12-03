---
title: "Link Shortener"
template: prd-epic
label: "Epic PRD"
version: 1.1.0
status: final
created: 2026-12-03
updated: 2026-12-03
---

# Link Shortener

## Table of Contents
- [Context](#context)
- [Journeys and flows](#journeys-and-flows)
- [Requirements](#requirements)
- [Rules, edge cases and failure modes](#rules-edge-cases-and-failure-modes)
- [Instrumentation](#instrumentation)
- [Chunky story slice map](#chunky-story-slice-map)
- [Open questions](#open-questions)

## Context
**Problem.** Long URLs are fragile to share — you must copy the entire URL, and a single missing or mistyped character breaks the whole link.

**Who has it.** Developers, and anyone who shares links and wants a shorter, safer-to-copy form.

**Core.** Paste a long URL → get a short one back; clicking the short link redirects to the original page.

**v1 scope.** In: shorten with 3 mixed options (short codes + readable slugs), redirect to original, list of your links, delete a link, custom short name, QR code per link, link expiry, one-click copy. Out for v1: click counters.

## Journeys and flows
### UJ-1 — Share a long link without it breaking
**Protagonist.** A developer (or anyone) who has a long, error-prone URL they need to send to someone.
**Starts at:** they have the long URL ready to share and want a shorter, safer form.

1. They open the shortener and **paste the long URL** into the input.
2. They **press Enter** — the product shows **3 options** generated from that URL: a random mix of **short codes** (`x7Kp2`) and **readable slugs** (`that-cool-article`) — e.g. two slugs + one code, or two codes + one slug.
3. They **pick one** short link — the product shows it ready to copy.
4. They **copy and send** the short link to the recipient.
5. The **recipient clicks** it — the product **redirects to the original page**.

**Value lands:** the recipient reaches the original page — nothing typed, nothing broken.

## Requirements
| ID | Requirement |
|---|---|
| FR-1 | **Shorten** — paste a long URL → get **3 options** at a time: a random mix of short codes and readable slugs (2 slugs + 1 code, or 2 codes + 1 slug) |
| FR-2 | **Pick & copy** — choose one of the 3; a **one-click copy** button copies the chosen short link |
| FR-3 | **Redirect** — clicking a short link takes the recipient to the original page |
| FR-4 | **Invalid URL rejected** — something that isn't a valid URL shows an error and **no link is created** |
| FR-5 | **Custom short name** — instead of only the generated options, request your own name (e.g. `yourapp.com/myproject`) |
| FR-6 | **Taken name rejected** — a custom name that's already used is rejected; an existing link is **never overwritten** |
| FR-7 | **List of links** — see every link you've created: short URL, original URL, when it was made |
| FR-8 | **Delete a link** — remove a short link; clicking it afterwards shows "no longer active" |
| FR-9 | **Link expiry** — set a date a link stops working; after it, clicking shows "this link has expired" |
| FR-10 | **QR code** — each link can produce a scannable QR code |

## Rules, edge cases and failure modes
| Case | What the product does |
|---|---|
| Pasted value is not a valid URL | Shows "that doesn't look like a valid URL"; no link is created |
| Recipient clicks a link past its expiry | Shows a "this link has expired" page (not the original) |
| Recipient clicks a deleted link | Shows a "this link is no longer active" page |
| Custom short name already taken | Tells the user it's taken and asks for another; never overwrites an existing link |
| Same long URL shortened twice | Creates a new short link (duplicates are allowed) |

## Instrumentation
**How you'll know it works — a week after it ships:** use it for real. Shorten a real link, have a friend (or a second browser) click it and land on the original page, scan a QR code with a phone, delete a link and click it. No dashboards, no metrics.

## Chunky story slice map
**S-1 — Shorten & share.** Paste a long URL → get 3 mixed options (short codes + readable slugs) → pick one → one-click copy → the recipient lands on the original page; invalid input is rejected up front and no link is created. Journey: UJ-1, all five beats.

**S-2 — Make it yours.** Request your own short name instead of the generated options; a taken name is rejected and an existing link is never overwritten. Journey: UJ-1 beats 2–3 (the choice step, via custom name).

**S-3 — Manage your links.** See every link you've created (short URL, original URL, when made); delete one; clicking a deleted link shows "no longer active." Journey: UJ-1 beats 3–5, extended with the list, the delete, and what a deleted link does at the final click.

**S-4 — Timebox & go paper.** A link can expire on a set date — after it, clicking shows "this link has expired"; any link can produce a scannable QR code. Journey: UJ-1 beat 5 (what a click does after expiry) and beat 4 (QR as a sharing format).

**100% FR Coverage Matrix**

| Requirement | Owning story |
|---|---|
| FR-1 | S-1 |
| FR-2 | S-1 |
| FR-3 | S-1 |
| FR-4 | S-1 |
| FR-5 | S-2 |
| FR-6 | S-2 |
| FR-7 | S-3 |
| FR-8 | S-3 |
| FR-9 | S-4 |
| FR-10 | S-4 |
| Instrumentation — "use it for real" | No recorded metrics — verified by each story's end-to-end demo |

Zero uncovered FRs or measurements.

## Open questions
None — every rule, edge case, and feature has a decided answer.
