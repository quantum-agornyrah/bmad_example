---
id: 1
type: story
title: "Shorten & share"
parent: epic-link-shortener
covers: [R1, R2]
after: []
refined: true
hitl: false
risk: low
---

# Shorten & share

## Description

The first working slice: paste a long URL, pick one of 3 short-link options, copy it with one click, and a recipient clicking it lands on the original page. Proves the whole core path end to end and rejects invalid input up front.

## Requirements

1. **Three mixed options** (R1 / FR-1)
   **Given** I have pasted a valid long URL into the app's input
   **When** I press Enter
   **Then** I see exactly 3 short-link options
   **And** the options are a random mix of short codes and readable slugs — two slugs + one code, or two codes + one slug
   **And** the readable slugs relate to the long URL — they hint at the destination, not gibberish

2. **Pick and one-click copy** (R1 / FR-2)
   **Given** the 3 options are showing
   **When** I pick one and press its copy button
   **Then** the short link is on my clipboard with a single click — no text selection
   **And** the product shows the chosen link ready to share

3. **Redirect to the original page** (R1 / FR-3)
   **Given** I have picked and copied a short link
   **When** a second person (or a second browser) clicks it
   **Then** the original page loads
   **And** the recipient types or corrects nothing

4. **Invalid URL rejected** (R2 / FR-4)
   **Given** I paste a value that is not a valid URL (for example "not a link")
   **When** I press Enter
   **Then** I see "that doesn't look like a valid URL"
   **And** no short link is created

## Boundaries

- Must not change: no user accounts — the links belong to this app instance (epic Decision, 2026-12-03)
- Must not change: click counters are out for v1 — nothing counts or shows clicks yet

## References

- parent — _bmad-output/epic-link-shortener/epic-link-shortener.md, Requirements R1, R2
- prd — _bmad-output/epic-link-shortener/prd-epic-link-shortener/prd-epic-link-shortener.md, UJ-1; rules: invalid URL
