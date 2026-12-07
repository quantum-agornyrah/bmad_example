# AGENTS.md

Instructions for AI agents working in this repo (and a quick map for humans).

## The project

A personal, single-user link shortener. Epic and tickets live in `_bmad-output/epic-link-shortener/`. App code lives in `link-shortener/`.

## Tech stack (fixed by user decision, 2026-12-07)

- Desktop app: **Electron** shell + **Vue 3** UI.
- A small **plain-Node HTTP server** (no framework — no Express, no Nuxt) serves the short links while the app is running.
- Storage: a **JSON file** (`link-shortener/data/`, gitignored). No database.
- Tests: **node:test**.

The user is experienced in Vue and Electron, and new to Node/Express/Nuxt. Prefer the simplest Vue and Electron idioms, keep the server part small and framework-free, and explain Node-specific pieces in plain terms in plans and reports.

Do not change the stack without an explicit user decision. If the user makes one, record it as a dated decision in the epic's Notes and update this file.
