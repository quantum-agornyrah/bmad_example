---
id: 3
type: story
title: "Manage your links"
parent: epic-link-shortener
covers: [R4]
after: [1, 2]
refined: true
hitl: false
risk: low
---

# Manage your links

## Description

The user sees every link they have created and can delete one. A deleted link shows "no longer active" instead of the original page.

## Requirements

1. **List of links** (R4 / FR-7)
   **Given** I have created several links
   **When** I open my list of links
   **Then** every link I have created appears
   **And** each shows its short URL, its original URL, and when it was made

2. **Delete a link** (R4 / FR-8)
   **Given** my list shows a link
   **When** I delete it
   **Then** it is gone from the list
   **And** clicking its short URL shows "no longer active" — not the original page

## Boundaries

- Must not change: deleting one link leaves every other link working (they still redirect)

## References

- parent — _bmad-output/epic-link-shortener/epic-link-shortener.md, Requirement R4
- prd — _bmad-output/epic-link-shortener/prd-epic-link-shortener/prd-epic-link-shortener.md, UJ-1 beats 3–5; rules: deleted link
