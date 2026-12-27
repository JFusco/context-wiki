---
slug: wiki-system
---
# Wiki system

## Architecture

The canonical global skill packages a deterministic repository installer, plan discovery and audit tools, authored wiki conventions, Git/GitHub integration, and an in-memory Markdown relationship model. Installed scripts and templates are checksum-protected; repository-owned topics, journals, and plan archives remain authored content.

The [global bootstrap plan](../plans/2026-08-20-global-wiki-skill-and-repository-bootstrap-f45de79a63.md) established this split. The later [self-hosting delivery](../plans/2026-08-23-self-host-the-wiki-with-standalone-claude-import-compatibility-37a2441a28.md) made this repository consume and validate its own installer.

The canonical checkout is also a private pnpm package. It uses dependency-free Markdown navigation and the `wiki:check` alias. Obsidian provides the visual reader. Consuming repositories remain package-manager-neutral.

The retired [graph viewer](./graph-viewer.md) records the former Sigma.js presentation.

## Plan relationship contract

Every implemented or partial plan archive must include implementation evidence and at least one existing topic. Non-executed audit rows may remain topicless because no archived body enters the graph.

Discovery and draft auditing do not invent topic names. The reviewing agent chooses durable topics, creates missing pages before applying an audit, and records substantive reconciliation in a journal entry. Direct archiving and `wiki check` enforce the same requirement so topicless executed-plan nodes cannot silently return.

## Discovery coverage

Plan discovery separates "no plan found" from "could not look". Any malformed, unreadable or unsupported record makes the result partial: recovered plans are kept, the manifest sets `coverage.complete` to false and the command exits 1. Status 2 stays reserved for failure. A record's declared type decides whether it can hold a plan, so a plan found anywhere else is reported and never replaces an earlier revision. The pre-commit hook only warns, because it is advisory.

Gap reports are safe to paste into an issue. They carry a store label, a line number and a fixed reason, and never parser messages, because those quote the input. Names that are not dated Codex paths are hashed since plan filenames often repeat a title. See [context-wiki issue 48](https://github.com/JFusco/context-wiki/issues/48).

## Boundaries

- Graph nodes remain Markdown files under `wiki/`.
- Topic existence checks preserve the existing symlink and path-containment defenses.
- The installer seeds `wiki/plans/INDEX.md` when missing, then leaves its authored rows outside checksum management.
- The [installer contract](./installer-contract.md) governs managed assets and standalone Claude imports.
- [Issue #5](https://github.com/JFusco/context-wiki/issues/5 — closed) tracks the topic-integrity repair.

- 2026-12-19 — Retired the standalone wiki visualization and generated relationship files. The router and integrity checker compute relationships directly from Markdown; full installation safely retires checksum-owned viewer assets and exact legacy generated output. See [context-wiki issue 42](https://github.com/JFusco/context-wiki/issues/42).
