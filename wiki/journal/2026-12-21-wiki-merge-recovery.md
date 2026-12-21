---
date: 2026-12-21
topics: [maintainer-workflow]
plans: [2026-12-21-recover-wiki-merges-after-transient-github-errors-2f78dcca9b.md]
issue: 'https://github.com/jfusco/context-wiki/issues/45'
issues: ['https://github.com/jfusco/context-wiki/issues/45']
---
# Recover wiki merges after transient GitHub errors

A shared minute and user quota caused simultaneous discovery failures across repositories.

Stagger hourly discovery, use repository reads, retry only transient reads and check the result of a failed merge before waiting for a fresh evaluation.

See `scripts/wiki/lib/merge-reads.cjs` and the [plan](../plans/2026-12-21-recover-wiki-merges-after-transient-github-errors-2f78dcca9b.md).
