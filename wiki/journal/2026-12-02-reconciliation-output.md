---
topics: [repository-automation]
issue: 'https://github.com/jfusco/context-wiki/issues/35'
plans: [2026-12-02-preserve-piped-reconciliation-summaries-0614b1f234.md]
issues: ['https://github.com/jfusco/context-wiki/issues/35']
---

# Complete piped reconciliation output

A downstream weekly run stopped when its summary reader received incomplete JSON. The CLI now lets Node drain stdout while preserving exit status 0 for success and 2 for a failed batch. A slow pipe test covers both paths through the shipped entry point and checks the last pull request in each summary. [Office run](https://github.com/JFusco/the-office/actions/runs/46543414242)
