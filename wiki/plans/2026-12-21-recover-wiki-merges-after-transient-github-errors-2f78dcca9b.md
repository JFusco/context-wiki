---
status: "implemented"
executed: true
evidence: ["scripts/wiki/lib/merge-reads.cjs"]
source_tool: "codex"
source: "wiki-merge-recovery.md"
topics: ["maintainer-workflow"]
digest: "2f78dcca9bdae6c4b08ee02e12d2aacfa0803a98009697ca9a5290b0113d9d69"
---

# Recover wiki merges after transient GitHub errors

A shared minute and user quota caused simultaneous discovery failures across repositories.

Stagger hourly discovery, use repository reads, retry only transient reads and check the result of a failed merge before waiting for a fresh evaluation.
