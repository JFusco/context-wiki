# Context Wiki Skill

An agent skill for creating and maintaining a durable, repository-local record of executed plans, design decisions, and substantive project history.

The skill works with Codex, Claude Code, and Cursor. It keeps source code authoritative for current behavior while preserving the reasoning behind changes in a Markdown wiki and deterministic Markdown navigation.

## What it provides

- An idempotent, checksum-protected repository installer.
- Shared wiki instructions in `AGENTS.md` and a thin `CLAUDE.md` import, preserving a pre-existing standalone `@AGENTS.md` file byte-for-byte.
- Plan discovery across Claude, Cursor, active Codex, and archived Codex plan stores.
- Evidence-based auditing and topic-linked archiving of executed plans.
- Topic, journal, and plan-ledger conventions for durable project history.
- A relationship model built directly from Markdown pages under `wiki/`.
- A shared weighted router for agents, with explicit route authority, relationships, and per-file/total byte estimates.
- Repository-qualified pull-request and issue evidence on each page; navigation resolves those citations as well as page names and aliases.
- Wiki validation, pre-commit integration, and optional GitHub Actions.
- Conflict protection for authored pages and locally modified managed files.

## Requirements

- Node.js 24.14.0 or newer.
- Git for hooks, history inspection, and repository-root detection.
- Optional: GitHub CLI (`gh`) for stronger merged-PR evidence during plan audits.
- pnpm 10 when developing this package or using its root command aliases. Installed target repositories can use the direct Node.js commands without installing dependencies. Strict retired-summary validation uses the bundled CommonMark parser in `scripts/wiki/lib/vendor/`; its pinned version and third-party notices are included. Agent navigation remains independent of that parser.

The core skill and its installed scripts use Node.js standard-library modules and do not require an `npm install`.

## Package commands

Use the local package commands or run the dependency-free navigation script directly:

```sh
pnpm install
pnpm test
pnpm wiki:check
node scripts/wiki/navigate.cjs --intent why --query "repository automation"
```

For visual exploration, open a local copy of the Markdown wiki in Obsidian. Navigation and validation need only Node.js and Markdown.

## Repository automation

The canonical checkout pins standalone `@commitlint/cli` and
`@commitlint/config-conventional`. `commitlint.config.cjs` owns the local policy,
and the tracked `.husky/commit-msg` hook invokes it directly. The `Quality` and
`Commit message lint` workflows run on Node 24.14.0; Commitlint also validates
the deterministic pull-request body contract.

Husky 9 dispatches Git hooks through `.husky/_`; the wiki installer attaches its
advisory pre-commit block to `.husky/pre-commit`, where the runner can execute it.
Create issues, commits, branches, and pull requests with ordinary Git and GitHub
commands following `AGENTS.md`. The wiki writer workflows require the `BOT_TOKEN`
repository secret.

## Install globally

Clone the repository into a persistent project checkout. Keep this checkout in place because every global agent entry will resolve directly to it:

```sh
mkdir -p ~/Projects
git clone https://github.com/JFusco/context-wiki.git ~/Projects/context-wiki
```

Symlink the checkout into each agent's global skills directory:

```sh
mkdir -p ~/.agents/skills ~/.codex/skills ~/.claude/skills
ln -s ~/Projects/context-wiki ~/.agents/skills/wiki
ln -s ~/Projects/context-wiki ~/.codex/skills/wiki
ln -s ~/Projects/context-wiki ~/.claude/skills/wiki
```

Each destination must be absent before linking. If an older copied installation exists, move it aside only after verifying the exact path; do not overwrite a real directory in place. When two agent skills directories already resolve to the same directory, create the link there once rather than duplicating it.

Verify that every installed entry resolves to the checkout:

```sh
readlink ~/.agents/skills/wiki
readlink ~/.codex/skills/wiki
readlink ~/.claude/skills/wiki
```

The canonical skill definition is then:

```text
~/Projects/wiki/SKILL.md
```

Update the checkout with `git -C ~/Projects/wiki pull --ff-only`; every linked agent sees the update immediately.

## Use the skill

Run the skill from the repository you want to document. `$wiki` is accepted as an equivalent invocation.

| Invocation | Behavior |
| --- | --- |
| `/wiki` | Initialize or reconcile the wiki, backfill plans, and validate. |
| `/wiki check` | Inspect installer drift and wiki validity without making changes. |
| `/wiki backfill` | Discover and audit historical plans, then validate. |
| `/wiki headless <wiki-root>` | Add deterministic navigation to an existing custom wiki without replacing its mechanics. |

Additional text can provide repository context or an explicit project path.

## Initialize manually

The installer can also be run directly:

```sh
node ~/.agents/skills/wiki/scripts/init-repository.cjs --repo /path/to/project
```

Useful options:

```text
--dry-run     Report managed-file drift without writing.
--github      Install GitHub workflows even when auto-detection is not sufficient.
--no-github   Skip GitHub workflows.
--agents-only Reconcile only the managed AGENTS.md wiki block. Do not write assets,
              hooks, workflows, graphs, or CLAUDE.md.
--headless-navigation --wiki-root <dir>
              Install only navigation scripts and managed agent traversal.
```

The installer resolves the Git root, preserves existing work, and adds or reconciles:

```text
AGENTS.md
CLAUDE.md
.githooks/pre-commit        # or an existing safe Husky/custom hook path
.github/workflows/          # for GitHub repositories
scripts/wiki/
wiki/
```

If `CLAUDE.md` already contains only `@AGENTS.md`, the installer treats it as compliant and leaves its bytes unchanged. Otherwise it creates or updates a managed import block so repository-specific Claude instructions can remain outside that block.

It does not create a separate `.cursor/rules/wiki.mdc` file. Cursor receives the wiki contract through the managed `AGENTS.md` block.

Headless mode requires the custom wiki root to exist. It installs no viewer, committed graph data, plan ledger, hook, or workflow and explicitly leaves the repository's authoring and validation conventions in place.

Use `--agents-only` to distribute the same managed block without reconciling any other installer-owned file. Combine it with `--headless-navigation` for repositories that own their wiki lifecycle, and add `--wiki-root <dir>` when their Markdown lives somewhere other than `wiki/`. This mode rejects `--github` and `--no-github` because it never touches workflows.

## Token-efficient navigation

The managed `AGENTS.md` block directs models to choose an intent before reading:

```sh
node scripts/wiki/navigate.cjs --intent why --query "<terms>"
node scripts/wiki/navigate.cjs --intent wiring --from <node-id> --to <node-id>
node scripts/wiki/navigate.cjs --intent impact --query "<terms>" --max-bytes 12000
```

The managed decision tree sends exact current-code, file, symbol, and command questions directly to source; single-topic rationale questions to the wiki index and its one matching page; and only cross-page why, wiring, ownership, or impact questions to the navigator. Queries use exact identifiers or repository-qualified GitHub references. When both endpoints are known, use exact `--from` and `--to` IDs.

Routes use deterministic weighted shortest paths: relationship costs, a hub penalty, a small byte penalty, and stable tie-breaking. Output lists the exact Markdown itinerary, each file's byte count, and total estimated load. Agents open those pages sequentially and stop when grounded; ambiguous matches are retried with one returned exact ID instead of opening every candidate. For custom roots, add `--wiki-root <dir>`. Wiki discovery never starts with `grep`, `find`, or recursive `rg`; after a router miss the only fallback is one root-scoped fixed-string `rg`, followed by one known source path or one focused question.

## Repository workflow

`Sync context wiki` writes the journal entry for every merged pull request with a substantive change, so an ordinary change adds none by hand. After executing a plan, the installed contract expects the implementing change and its context update to ship together:

1. Archive the executed plan with delivery evidence and at least one existing topic.
2. Add a chronological journal entry.
3. Update the affected topic page with the durable decision.
4. Validate Markdown and relationships.

Plan discovery reports whether it could evaluate every record it selected:

| Exit | Meaning |
| --- | --- |
| 0 | Complete. Every selected record was evaluated. |
| 1 | Partial. Recovered plans are kept, but at least one record or file was skipped or only partly evaluated. |
| 2 | Failed. |

The JSON result carries the same answer as `coverage.complete`, with one `coverage.gaps` entry per source and cause: `store`, `source`, `reason` (`malformed`, `unreadable` or `unsupported`), `detail`, `count` and the first ten `lines`. Blank lines and unrelated events are not gaps. A plan inside a record whose type is missing or does not carry plans, or inside a message nested where its role or type does not allow one, is reported as `record-shape` and not recovered. Gaps never include record contents or full paths. A dated Codex session is named by its path inside the store; any other source is shown as `sha256:` plus the first 12 digits of the SHA-256 of that path, so you can match it locally. Codex sessions compressed to `.jsonl.zst` are reported as unsupported unless the same run evaluated the plain copy beside them.

The reliable direct commands are:

```sh
node scripts/wiki/archive-plan.cjs path/to/plan.md --status implemented --evidence "PR #123" --topic topic-slug
node scripts/wiki/check.cjs
```

Implemented and partial archives without a topic are rejected by both the archive/audit path and `wiki check`. Historical rows that were not executed may remain topicless.

An archived plan can retain historical Markdown links to missing files. Topics declared in its frontmatter must exist. The advisory pre-commit hook reports plans that still need an evidence audit.


## GitHub automation

When the target is a Git repository with a GitHub `origin`, the installer adds four workflows:

- `Wiki integrity`
- `Sync context wiki`
- `Sync wiki issue state`
- `Merge wiki PRs`

The write workflows require a `BOT_TOKEN` repository secret with contents and pull-request write access. They propose reviewable `bot/wiki-*` branches rather than writing directly to the default branch.

Automatic merge sync and numbered replay only reconcile pull requests merged into the repository default branch. Batch replay and weekly issue-state refresh share the `wiki-maintenance` concurrency group because both update `bot/wiki-maintenance`.

After processing a batch, the CLI writes its JSON summary before exiting. Per-PR failures appear in the summary and set exit code 2. If the initial PR listing fails, the CLI reports the error on stderr.

`Sync context wiki` is merge-event driven and supports manual replay by merged PR number or an optional `since` date; with neither input it inspects the preceding 90 days. It records every same- or cross-repository issue cited with a GitHub closing keyword, merges that evidence into an existing journal when present, and ignores arbitrary or fenced citations. GitHub file status distinguishes newly authored journals from formatting-only edits to historical journals; modified journals are reused only when their PR metadata is pending or already names the merged PR. `Sync wiki issue state` runs Mondays at `30 11 * * 1`, refreshes cited issue state, and runs the same missed-merge audit. Both use dependency-free Node scripts, paginate GitHub REST evidence, suppress unavailable Graphify bot hooks, use authenticated force-with-lease, reuse an unchanged maintenance PR, and reopen an unmerged bot PR when appropriate. `Wiki integrity` also invokes `node scripts/wiki/check.cjs` directly, so portable wiki jobs do not install application dependencies or browsers.

All four workflows set `package-manager-cache: false` on `actions/setup-node`.
They run Node scripts directly, so a project that declares npm in `package.json`
needs no root lockfile. Newer `setup-node` releases would otherwise detect npm,
try to restore its cache and fail before any wiki script runs. The pinned v4
action never caches by default and does not declare this input. Until the pin
moves to a release that does, GitHub shows a harmless `Unexpected input(s)
'package-manager-cache'` warning on these jobs.

The installer spreads hourly merge checks by repository name. Repository reads use
the workflow token and retry HTTP 502, 503 and 504 twice with increasing randomized
delays. Quota errors, denied access and persistent outages stay visible. An empty
sweep never needs to look up the bot. Identity checks, rollups and writes use the
bot token. After a merge error the workflow reads the PR again. A confirmed merge
finishes the job and a confirmed base change waits for a fresh evaluation.

`Merge wiki PRs` (`scripts/wiki/merge-wiki-sync.cjs`) runs when either sync workflow succeeds, hourly, and on manual dispatch from the default branch. It merges an open `bot/wiki-sync/<n>` or `bot/wiki-maintenance` PR only when the `BOT_TOKEN` account wrote it, its title and body are canonical (an optional ` [skip release]` title suffix is accepted), every commit is by `github-actions[bot]`, it changes only authored `wiki/**/*.md`, and `Wiki integrity`, the latest run of each workflow named in `WIKI_REQUIRED_CHECKS` (`Quality,Commit message lint,Wiki integrity` as installed) with all of its jobs, and every other check have passed, with none still running; a skipped or neutral job counts as passing. A name matches an Actions workflow, or a commit status context; a check run from another app never stands in for one. A conflicting PR gets one rebuild request per head, and at most three in all: a recorded PR comment, then a dispatch of the workflow that wrote it; the rebuilt head is merged by a later run. A head that still conflicts after its rebuild finished is left for a person and fails the run. It never commits or pushes. It also needs `BOT_TOKEN` to have Actions write access, to dispatch a rebuild. A named check that never reports on a PR's head fails the run after its wait, so a misnamed check is seen. With no checks named it merges nothing; a repository with other check workflows edits `WIKI_REQUIRED_CHECKS` in its installed workflow. A rebuild whose dispatch is not confirmed is not requested again until a person deletes its comment.

## Validate this skill

From this repository:

```sh
node scripts/validate-install.cjs
node scripts/test.cjs
pnpm run verify:push
pnpm run verify:ci
```

## Repository layout

```text
SKILL.md                    Agent instructions and supported invocations
agents/openai.yaml          Skill display metadata and invocation policy
scripts/                    Installer, updater, validator, and test suite
assets/repository/          Files installed into a target repository
```

Authored wiki content remains owned by the target repository. Managed mechanics are updated only when their recorded checksum still matches; otherwise the installer reports a conflict for review.

`wiki/plans/INDEX.md` is a create-only seed rather than a checksum-managed asset. After initialization, archive and audit tools own its authored rows, so routine installer reconciliation preserves the ledger without reporting it as drift.

## Commit messages

Use a specific scoped Conventional Commit, for example
`fix(auth): reject expired reset tokens`. Begin the subject with an action verb
and keep the subject at most 50 characters. Leave a blank line before an
optional body; explain the reason, impact, or tradeoff when the diff alone does
not make it clear. Wrap body and footer lines at 72 characters. Mark breaking
changes with `!` or a `BREAKING CHANGE:` footer. Follow the repository's
commitlint rules for allowed types and scopes. Avoid vague or ticket-only
subjects.

## Maintainer code map

Graphify 0.9.36 maps the installer scripts and shipped repository scripts; `.graphifyignore` excludes tests,
documentation, generated files, dependencies, and local state. This code map
is separate from the Markdown-only context wiki. The repository-local
[Graphify skill](.agents/skills/graphify/SKILL.md) covers queries and refreshes.
After `pnpm install --frozen-lockfile` and installing Graphify 0.9.36, run
`graphify hook install` and `graphify hook status` once per clone. Native Git
hooks refresh the map after commits and checkouts; run
`PYTHONHASHSEED=0 graphify update .` after pulls or merges. Commit the graph,
HTML, report, manifest, analysis, and labels; keep caches, machine paths, and
query memory local. No agent tool hooks are installed.
