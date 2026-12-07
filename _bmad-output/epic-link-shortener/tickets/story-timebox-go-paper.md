---
id: 4
type: story
title: "Timebox & go paper"
parent: epic-link-shortener
covers: [R5, R6, R7]
after: [1, 3]
refined: true
hitl: true
risk: low
---

# Timebox & go paper

## Description

A link can expire on a date the user sets, and any link can produce a scannable QR code. A person (you or a friend) closes the epic with the "use it for real" pass: clicking a shortened link, scanning a QR code with a phone, and clicking a deleted or expired link.

## Requirements

1. **Link expiry** (R5 / FR-9)
   **Given** I have set a date a link stops working
   **When** that date has passed and someone clicks the link
   **Then** a "this link has expired" page shows
   **And** the original page never loads

2. **A live link is not cut short** (R5 / FR-9)
   **Given** a link whose expiry date is still in the future
   **When** it is clicked
   **Then** the original page loads as before

3. **QR code** (R6 / FR-10)
   **Given** I have a link
   **When** I generate its QR code
   **Then** a phone camera scans it and opens the short link
   **And** clicking through lands on the original page

4. **Use it for real** (R7 / Instrumentation)
   **Given** the whole app is running
   **When** I run the real-usage pass: shorten a real link, have a friend or a second browser click it, scan a QR code with a phone, delete a link and click it
   **Then** each check lands where the epic's Done when says — the original page, "no longer active", "this link has expired"
   **And** no dashboard or metric is required for the pass to hold

## Boundaries

- Must not change: the shorten → copy → redirect flow (stories 1–3) still works after expiry and QR are added

## References

- parent — _bmad-output/epic-link-shortener/epic-link-shortener.md (Requirements R5, R6, R7)
- prd — _bmad-output/epic-link-shortener/prd-epic-link-shortener/prd-epic-link-shortener.md (UJ-1 beats 4–5; rules: expired link; Instrumentation)
