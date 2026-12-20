---
slug: graph-viewer
---
# Graph viewer

## Presentation contract

Retired in December 2026 in favor of Obsidian. The former wiki viewer used the same Sigma.js presentation pattern as the Build Orchestration reference: a dark left control rail, dynamic type legend, search, reset, neighborhood focus, a right-side node detail panel, and Source/Target shortest-route controls. Graphology seeded nodes in a circle and ran 300 ForceAtlas2 iterations in the browser before Sigma rendered them. The circular coordinates stored in deterministic `graph.json` output were not the final presentation layout.

The viewer enforced the [wiki system](./wiki-system.md) boundary: every graph node ID must start with `wiki/`. The reference presentation did not broaden the graph into source code or tooling.

The browser and `scripts/wiki/navigate.cjs` shared explicit edge, hub, and byte costs. Search and node details included repository-qualified PR/issue evidence. Route output showed Source→Target authority, each relationship, per-page bytes, and total estimated load so an agent could stop after the smallest grounded itinerary.

## Multi-repository serving

The local server tried port 4173 first. If an unconfigured launch found that port occupied, it advanced until it found an available port and printed the selected URL. This permitted viewers from multiple repositories to run simultaneously.

An explicit `GRAPH_PORT` or legacy `WIKI_GRAPH_PORT` was strict. If that requested port was occupied, the server failed instead of silently changing an automation-controlled endpoint.

## Installer ownership

The canonical HTML, CSS, JavaScript, and server lived under `assets/repository/scripts/wiki/`. The checksum-protected installer distributed those files to `scripts/wiki/` in consuming repositories. Those shared viewer assets and the server were removed in issue 42. The installer now distributes Markdown navigation and validation scripts.
