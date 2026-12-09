# Walkthrough: `server.js` — learning to read your link-shortener engine

Target: [server.js](../../../link-shortener/server.js) (1,129 lines, plain
JavaScript + Node). This is a **learning walkthrough**: each block is one
"room" of the file, read at your pace. A block is done when *you* say so.

Legend: ☐ not visited · ◐ in progress · ☑ you accepted it

---

## ☑ Block 1 — Intent: why this file exists, and why we're reading it

You built a link shortener through four tickets without reading the engine.
You asked: *"do I need to know the whole code for BMAD?"* (No.) and *"is
server.js plain JavaScript or Node.js?"* (Plain JavaScript, ~95%, plus a
short list of Node vocabulary.) This walkthrough's goal is not to make you a
Node programmer — it's that you can open any section of this file, know what
room you're in, and recognize what the strange lines mean.

Source: session conversation 2026-12-09; product intent from
[the epic](../epic-link-shortener.md) and tickets 1–4.

## ☑ Block 2 — Broad strokes: the four rooms

The file is a story told top-to-bottom, and it literally labels its parts
with banner comments. The five places a reader opens first:

- [server.js:49-52](../../../link-shortener/server.js#L49-L52) — the toolbox
  imports (`require`) — everything the file can use.
- [server.js:55](../../../link-shortener/server.js#L55) — Room 1: **pure
  helpers** — URL/name validators and the name generators. No files, no
  network; pure input→output.
- [server.js:308](../../../link-shortener/server.js#L308) — Room 2: **the
  notebook** — `loadStore`/`saveStore`, the JSON file that IS the database.
- [server.js:703](../../../link-shortener/server.js#L703) — Room 3: **the
  clerk** — `createServer`, containing every API handler, plus the routing
  table at [server.js:1049-1075](../../../link-shortener/server.js#L1049-L1075)
  and the redirect at [server.js:1019](../../../link-shortener/server.js#L1019).
- [server.js:1099](../../../link-shortener/server.js#L1099) — Room 4: **the
  front door** — "run me directly?" startup, and
  [module.exports:1119](../../../link-shortener/server.js#L1119), the file's
  public counter of borrowed tools.

One sentence to hold the whole design: *pure helpers make decisions, the
notebook remembers them, the clerk answers visitors, the front door decides
whether to start at all.*

## ◐ Block 3 (reopened) — The parts drawer: imports and constants

`require` lines and the shared constants (the short-code alphabet, the
reserved name `api`). Smallest slice — the warm-up room.

## ☐ Block 4 — The vending machine: pure helpers (lines 75–305)

`validateUrl`, `validateCustomName`, the generators behind your 3 suggestions
(`deriveWords`, `slugFor`, `generateCode`, `generateOptions`). The heart of
"why do my links look like that".

## ☐ Block 5 — The notebook: the JSON store (lines 324–356)

`loadStore` / `saveStore` — how a file becomes a database, and where the
create-on-commitment rule is enforced (only *committed* entries are written).

## ☐ Block 6 — Front-of-house: pages and small server utilities (358–698)

The three little HTML pages a lost visitor sees (not-found / gone / expired),
the envelope helpers (`send`, `sendJson`, `fail500`), the chunked-body reader
`readJsonBody`, `locationHeader` (the unicode-safe redirect fix), `lanIp`
(the QR reason), and static file serving.

## ☐ Block 7 — The clerk: createServer and the routing table (703–1088)

Seven handlers (`handleShorten` … `handleGet`) and the eight-line routing
table that dispatches every request. Ends by tracing ONE real request — a
Copy click — end to end through this room.

## ☐ Block 8 — The front door: startup and exports (1090–1129)

`require.main === module` (why the same file is both app and library), the
port-in-use friendly error, `0.0.0.0` (the LAN decision behind QR scanning),
and `module.exports` — who borrows what (tests, Electron).

## ☐ Block 9 — Periphery: the companions

- [test/routes.test.js](../../../link-shortener/test/routes.test.js) — the
  54 guardians, mostly testing Room 3 through the real HTTP interface.
- [test/shorten.test.js](../../../link-shortener/test/shorten.test.js) —
  tests Rooms 1's generators directly.
- [docs/decisions/](../../docs/decisions/) — the three ADRs explaining the
  why behind Rooms 2 and 4.
