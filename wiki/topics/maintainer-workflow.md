# Maintainer workflow

## Commit messages

Use a specific scoped Conventional Commit subject with an action verb and a
subject of at most 50 characters. Add a body when the reason, impact, or tradeoff
is not clear from the diff. Wrap body and footer lines at 72 characters and use
`!` or `BREAKING CHANGE:` for a breaking change. The repository's commitlint
configuration remains the enforcement source; history is not rewritten.

## Code map

Graphify 0.9.36 maps installer scripts and shipped repository scripts. The code map was introduced from local AST extraction without model calls. A repository-local
skill guides CLI queries and source verification. Native post-commit and
post-checkout hooks refresh the shared map; each clone runs `graphify hook install` to register its hooks and local merge driver. The shareable graph,
HTML, report, manifest, analysis, and labels are committed. Caches, machine
paths, and query memory remain local; `graphify-out/memory/` stays empty.

The context wiki is the authority for rationale and change history, and its
graph indexes Markdown only. Graphify's code map does not add wiki graph nodes
or install agent tool hooks.

## Wiki writer safeguards

The credentialed merge workflow verifies that numbered runs target the
repository default branch before checkout. Batch replay and issue-state
refresh share a concurrency group because both update the maintenance branch
and pull request. Issue-state refresh runs Mondays at 11:30 UTC.

The advisory commit hook preserves Git's staged and unstaged status columns.
It leaves graph outputs alone when wiki inputs have unstaged changes or status
cannot be read. Archived plans may retain historical body links, and their
declared topics must resolve.

Tracked by [context-wiki issue 28](https://github.com/JFusco/context-wiki/issues/28).

- 2026-12-21 — Stagger hourly discovery, use repository reads, retry only transient reads and check the result of a failed merge before waiting for a fresh evaluation. [Journal](../journal/2026-12-21-wiki-merge-recovery.md)

## Office delivery

Workers reuse the assigned issue and stay within their stage. The Office publishes
and closes board work after review and checks. Interactive sessions follow the
[agent guide](../../AGENTS.md) and need user authorization to merge. This split
prevents duplicate issues and competing writers on an assigned branch.

### Dependency maintenance

[Renovate](../../renovate.json) extends the shared standard consumer preset
with Monday lockfile maintenance. Pin Courier proposes updates. The Office
reviews and merges eligible update PRs, including retained Dependabot work.
The Dependency Dashboard is an inventory and stays in Block.

## Dependency pull requests

Only ready same-repository Renovate PRs from the verified Pin Courier app use the generated dependency description in place of the human checklist. Title, commit and Quality checks remain mandatory. Update the CLI, conventional preset, installer validation and Renovate version constraint together when upgrading Commitlint.

## Keep template guidance out of installed projects

The [maintainer guide](../../assets/AGENTS.md) stays above the copied tree. Receiving projects retain their own instructions. The installer owns the wiki block and the updater delegates to it.

[Decision and verification](../journal/2027-01-01-instruction-boundaries.md)
