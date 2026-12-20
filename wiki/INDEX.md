# Context wiki

This wiki is the durable project record for decisions, executed plans, and substantive change history.

## Start here

- [Wiki mechanics](./MECHANICS.md) — authoring, plan capture, validation, and automation.
- [Plan ledger](./plans/INDEX.md) — executed-plan archives and historical audit results.
- [Maintainer workflow](./topics/maintainer-workflow.md) — commit guidance and Graphify code-map boundaries.
- `wiki/topics/` — durable decision and domain pages.
- `wiki/journal/` — chronological substantive-change entries.

For a direct single-topic history or rationale question, use the links above and open only the page they route to. Only for a cross-page question, run `node scripts/wiki/navigate.cjs --intent why --query "<terms>"` (or `wiring` / `impact`) and read only its byte-counted itinerary. Never bulk-load `wiki/`. If navigation returns candidates or no route, retry with exact `--from` and `--to` node IDs; if ambiguity remains, ask one focused question or use one targeted `rg`.

Open the Markdown wiki in Obsidian for personal browsing and visual exploration. Agent routes are computed directly from Markdown.
