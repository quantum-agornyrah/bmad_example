# Deferred work — epic-link-shortener

- source_plan: `tickets/story-timebox-go-paper-plan.md`
  summary: `handleDeleteLink` does not value-guard its store lookup — a hand-edited `links.json` holding a truthy non-object entry (e.g. `"seed": "junk"`) passes the `!entry` check, and the tombstone assignment then silently no-ops while the handler answers 200.
  evidence: Pre-existing (shipped with ticket 3), not caused by the expiry change; reachable only via a hand-edited data file. The story-4 review patched the same class in the new `handleSetExpiry` per the invariant story 2/3 reviews established for store lookups; fixing DELETE itself touches frozen story-3 behavior, so it sits here until a story plans it.
