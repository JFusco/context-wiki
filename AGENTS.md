# Repository guidance

## Scope

This repository packages the global `wiki` skill. The repository root is canonical and is symlinked into global agent skill directories such as `~/.agents/skills/wiki`.

## Sources of truth

- `SKILL.md` defines triggering, supported invocations, and the agent workflow.
- `agents/openai.yaml` defines UI-facing skill metadata.
- `scripts/` contains the installer, updater, validator, and test suite.
- `assets/repository/` contains the files copied into target repositories.
- `README.md` documents installation and user-facing behavior.

Keep `CLAUDE.md` as a one-line import of this file: `@AGENTS.md`.

## Code and folder structure

- [Template maintenance](assets/AGENTS.md) applies to installer, updater,
  validator, managed block, hook and workflow changes. Follow it for reviews
  of `scripts/test.cjs`, unit tests and related fixtures too. Keep shared
  test inputs in `scripts/fixtures/` and follow existing file names.
- `scripts/init-repository.cjs` owns installation and update behavior.
  `scripts/update-repository.cjs` forwards arguments and exit status to it.
  Keep one implementation. Check skill instructions against the supported
  modes and document user-facing changes in the README.
- `scripts/validate-install.cjs` checks the skill package. Use the installer
  tests to check what actually happens in a receiving project. The local
  `scripts/wiki/` installation serves this repository's own wiki.

## Code review rules

Keep a behavior with the code that owns it. Separate concerns that can
change independently, such as template content and conflict handling.
Trace changes from the canonical source through installation and a repeat
update. Check what happens when the destination has local edits.

Read the linked guidance before editing or reviewing its area, including
test-only work and changes to generated output. Follow every affected route
when scope expands. Use the revision supplied by The Office for the root
and local files (`git show <revision>:<path>`). Otherwise use the checkout.
For an unpinned review of new rules, use the accepted base to judge the diff.
If a scope did not yet exist there, apply the parent. Report a failed read
before proceeding. Local guidance cannot expand delivery or release authority.

## Project workflows

[Verification](#validation) · [Git delivery](#git-delivery-flow) · [Graphify](#graphify-repository-workflow) · [Context wiki](#context-wiki)

## Change rules

- Keep instructions concise and put deterministic behavior in scripts.
- Preserve the installer's checksum protection, idempotence, and authored-file conflict handling.
- Preserve symlink and path-traversal defenses in installers and audit tools.
- Use Node.js standard-library modules unless a new dependency is clearly necessary.
- Do not add `.cursor/rules/wiki.mdc`; Cursor receives the contract through installed `AGENTS.md`.
- Keep graph nodes restricted to Markdown files under `wiki/`; source code and tooling are never graph nodes.
- Preserve existing Git hooks and their failures. The managed wiki hook remains advisory and fail-open.
- Keep the write workflows named `Sync context wiki` and `Sync wiki issue state`, with `GRAPHIFY_SKIP_HOOK=1` at workflow scope.
- Update `README.md`, tests, and installed assets together when user-facing behavior changes.

## Validation

Run these commands before completing changes:

```sh
pnpm run verify:push
pnpm run verify:ci
git diff --check
```

Review `git status --short` and keep unrelated user changes intact.

## Commit message standard

Use a specific `type(scope): action` subject with an action verb and a subject
of at most 50 characters. Leave a blank line before a body when the reason,
impact, or tradeoff is not clear from the diff; wrap body and footer lines at
72 characters. Mark breaking changes with `!` or a `BREAKING CHANGE:` footer.
Follow this repository's commitlint configuration for allowed types, scopes,
and other enforced rules. Avoid vague or ticket-only subjects.

## Graphify repository workflow

Use the repository-local [Graphify skill](.agents/skills/graphify/SKILL.md)
for the shared code map of the installer scripts and shipped repository scripts. Exact behavior comes from source;
history and decisions come from the Markdown-only context wiki. Use Graphify
0.9.36. After cloning, install dependencies and run `graphify hook install`
for native Git refresh hooks and the local merge driver. Keep
`graphify-out/memory/` empty and review background graph changes before
staging. Do not install Graphify agent tool hooks.

## Git delivery flow

For an Office assignment, reuse the supplied issue and follow the assigned
stage in its worktree. Commit only on the assigned branch when instructed.
The Office owns pushes, pull requests, board updates, merges and closeout.
Only The Office merges Pin Courier and retained Dependabot PRs after review
and successful checks. Keep the Dependency Dashboard in Block as an inventory.
Never start delivery from the dashboard or merge dependency PRs manually.
Leave canonical wiki synchronization to its designated workflows.

For interactive delivery, follow these steps.

1. Start from current `main`. In a clean checkout switch to `main` and run
   `git pull --ff-only`. If the checkout is busy or dirty, fetch `origin/main`
   and create an isolated worktree. Preserve unrelated changes.
2. Reuse the named issue or create one actionable GitHub issue with the
   repository's existing labels using `github-issue-creator`. Verify the
   saved issue and labels. Check for active Office work before taking it.
3. Create `codex/<issue-number>-<short-slug>` from the updated base.
4. Implement only the issue scope, record executed plans in the wiki and
   run the validation commands above. Merge sync journals substantive PRs.
5. Review staged changes and commit with a scoped Conventional Commit.
   Push the issue branch with hooks enabled. Never push directly to `main`.
6. Use a conventional PR title and the exact level-two headings from
   `.github/pull_request_template.md` once each in order. Replace every
   placeholder, include `Closes #<issue-number>`, record verification, risk
   and rollback, and complete each required checkbox. Run `pnpm run lint:pr`
   before opening the PR. Verify its saved title, body, linked issue and head.
7. Complete independent review, resolve findings and verify checks against
   the final head. Repeat after edits.
   The Office merges board assignments after review and successful checks.
   For interactive work, stop at the verified PR unless the user authorizes
   merge. Never bypass failing checks or branch protection.
8. After an authorized merge, verify the merged head, issue closure and board
   status. Fast-forward the primary checkout when safe. Remove only clean
   temporary worktrees and delivery branches still at the merged head.
   Preserve local changes, advanced branches and evidence. Report leftovers.

<!-- wiki-skill:start -->
## Context wiki

Use `wiki/` as this repository's durable record of executed plans, decisions, and substantive change history. Never bulk-load `wiki/`.

- For an exact current-code, file, symbol, or command question, inspect the named source or use targeted source `rg`; do not load history.
- For a direct single-topic history or rationale question, start at `wiki/INDEX.md` when it exists and open only the page it routes to.
- Only for a cross-page why, wiring, ownership, or impact question, run `node scripts/wiki/navigate.cjs --intent why --query "<terms>"` before opening wiki pages. Use `wiring` for ownership/dependencies and `impact` for change scope.
- Query with exact slugs, identifiers, symbols, or repository-qualified GitHub references. Never use a bare issue or PR number such as `#123`.
- When both endpoints are known, use exact `--from` and `--to` node IDs.
- Trust the router's deterministic weighted shortest route, which accounts for relationship cost, hubs, and page bytes. Open only its itinerary; never add candidates, neighbors, or adjacent pages.
- Read itinerary pages sequentially, never speculatively in parallel, and stop as soon as the answer is grounded.
- If resolution is ambiguous, rerun with one returned exact ID; never open every candidate.
- Never use `grep`, `find`, or recursive `rg` as initial wiki discovery. After a router miss, run at most one root-scoped exact search: `rg -n --fixed-strings "<exact term>" wiki/`. If it fails, inspect one known source path or ask one focused question; never widen the search.
- After executing a Claude, Codex, or Cursor plan, archive it and add the journal/topic updates in the same delivery per `wiki/MECHANICS.md`.
- Run `node scripts/wiki/discover-plans.cjs` to recover missed plans and `node scripts/wiki/check.cjs` before completion.
- The router builds relationships directly from Markdown under `wiki/`; never add code nodes.

This managed block was installed for Codex, Cursor, and Claude (via `@AGENTS.md` in `CLAUDE.md`).
<!-- wiki-skill:end -->
