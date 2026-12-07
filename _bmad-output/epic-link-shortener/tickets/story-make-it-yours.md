---
id: 2
type: story
title: "Make it yours"
parent: epic-link-shortener
covers: [R3]
after: [1]
refined: true
hitl: false
risk: low
---

# Make it yours

## Description

Instead of the generated options, the user can request their own short name. A taken name is rejected and never overwrites an existing link.

## Requirements

1. **Custom short name** (R3 / FR-5)
   **Given** I have pasted a valid long URL and the options are showing
   **When** I request my own short name (for example myproject) instead of picking an option
   **Then** a short link with exactly that name is created
   **And** clicking it redirects to the original page

2. **Taken name rejected, never overwritten** (R3 / FR-6)
   **Given** a link already exists with the name myproject
   **When** I shorten another URL and request myproject
   **Then** I am told the name is taken and asked for another
   **And** no link is created under that name
   **And** the existing link still works and redirects to its own original page

## Boundaries

- Must not change: the generated 3-options flow still works alongside custom names (story 1)

## References

- parent — _bmad-output/epic-link-shortener/epic-link-shortener.md, Requirement R3
- prd — _bmad-output/epic-link-shortener/prd-epic-link-shortener/prd-epic-link-shortener.md, UJ-1 beats 2–3; rules: custom short name already taken
