#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function main() {
  const root = path.resolve(__dirname, "..");
  const errors = [];
  const required = [
    "SKILL.md", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "commitlint.config.cjs", ".github/pull_request_template.md", ".github/workflows/quality.yml", ".github/workflows/commitlint.yml", ".husky/commit-msg",
    "agents/openai.yaml", "scripts/init-repository.cjs", "scripts/retire-legacy-graph.cjs", "scripts/update-repository.cjs", "scripts/test.cjs", "assets/repository/wiki/INDEX.md",
    "assets/repository/scripts/wiki/discover-plans.cjs", "assets/repository/scripts/wiki/archive-plan.cjs",
    "assets/repository/scripts/wiki/check.cjs",
    "assets/repository/scripts/wiki/reconcile-merges.cjs",
    "assets/repository/scripts/wiki/navigate.cjs", "assets/repository/scripts/wiki/routing.cjs", "assets/repository/scripts/wiki/routing-policy.json",
    "assets/repository/scripts/wiki/lib/frontmatter.cjs", "assets/repository/scripts/wiki/lib/github-refs.cjs", "assets/repository/scripts/wiki/lib/wiki-graph.cjs", "assets/repository/scripts/wiki/lib/retired-links.cjs", "assets/repository/scripts/wiki/lib/vendor/markdown-it.cjs", "assets/repository/scripts/wiki/lib/vendor/markdown-it-LICENSE.txt",
    "assets/repository/.github/workflows/wiki-check.yml", "assets/repository/.github/workflows/wiki-sync.yml",
    "assets/repository/.github/workflows/wiki-issue-sync.yml", "assets/repository/.github/workflows/wiki-sync-merge.yml",
    "assets/repository/scripts/wiki/merge-wiki-sync.cjs",
  ];
  for (const relative of required) if (!fs.existsSync(path.join(root, relative))) errors.push(`missing ${relative}`);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  if (manifest.devDependencies?.["@commitlint/cli"] !== "20.5.3" || manifest.devDependencies?.["@commitlint/config-conventional"] !== "20.5.3") errors.push("standalone Commitlint dependencies must be pinned to 20.5.3");
  if (manifest.scripts?.commit || manifest.scripts?.["pr:create"]) errors.push("removed assisted delivery scripts must not remain");
  if (manifest.scripts?.["verify:push"] !== "pnpm run validate" || manifest.scripts?.["verify:ci"] !== "pnpm run test:unit && pnpm run test:tooling && pnpm run validate") errors.push("repository verification aliases are incomplete");
  const qualityWorkflow = fs.readFileSync(path.join(root, ".github/workflows/quality.yml"), "utf8");
  if (!qualityWorkflow.includes("run: pnpm run verify:ci") || !qualityWorkflow.includes("wiki/*)") || !qualityWorkflow.includes("github.event.pull_request.draft") || /run: pnpm (?:run )?validate/.test(qualityWorkflow)) errors.push("Quality must classify draft and wiki-only pull requests before invoking verify:ci");
  const commitlintWorkflow = fs.readFileSync(path.join(root, ".github/workflows/commitlint.yml"), "utf8");
  const wikiWorkflows = [
    fs.readFileSync(path.join(root, ".github/workflows/wiki-check.yml"), "utf8"),
    fs.readFileSync(path.join(root, ".github/workflows/wiki-sync.yml"), "utf8"),
    fs.readFileSync(path.join(root, ".github/workflows/wiki-issue-sync.yml"), "utf8"),
    fs.readFileSync(path.join(root, ".github/workflows/wiki-sync-merge.yml"), "utf8"),
  ];
  if (!wikiWorkflows[1].includes("scripts/wiki/reconcile-merges.cjs") || !wikiWorkflows[1].includes("pr_number:") || !wikiWorkflows[1].includes("since:") || !wikiWorkflows[1].includes("gh api --method PATCH")) errors.push("Sync context wiki must support REST-based single and batch reconciliation");
  const mergeReconciler = fs.readFileSync(path.join(root, "scripts/wiki/reconcile-merges.cjs"), "utf8");
  const mergeWriter = fs.readFileSync(path.join(root, "scripts/wiki/on-merge-sync.cjs"), "utf8");
  if (!mergeReconciler.includes("changedFiles:") || !mergeWriter.includes("item.status !== 'added'")) errors.push("merge reconciliation must distinguish added journals from formatting-only modifications");
  if (!mergeWriter.includes("function quoteYaml") || !mergeWriter.includes("function renderFlowList") || !mergeWriter.includes("function markdownCode")) errors.push("merge reconciliation must emit formatter-stable frontmatter and Markdown paths");
  for (const workflow of [qualityWorkflow, commitlintWorkflow, ...wikiWorkflows]) {
    if (!workflow.includes('FORCE_JAVASCRIPT_ACTIONS_TO_NODE24: true') || !workflow.includes('node-version: "24.14.0"')) errors.push("every canonical workflow must use Node 24.14.0");
  }
  for (const workflow of wikiWorkflows) if (/corepack|pnpm install|playwright install/i.test(workflow)) errors.push("portable wiki workflows must not install application dependencies or browsers");
  for (const workflow of wikiWorkflows) if (!/\n {10}package-manager-cache: false\n/.test(workflow)) errors.push("portable wiki workflows must disable automatic package manager caching in setup-node");
  if (!wikiWorkflows[0].includes("run: node scripts/wiki/check.cjs") || /\n\s+push:/.test(wikiWorkflows[0])) errors.push("Wiki integrity must run the direct Node check without a main push trigger");
  if (!wikiWorkflows[2].includes('cron: "30 11 * * 1"') || !wikiWorkflows[2].includes("scripts/wiki/reconcile-merges.cjs")) errors.push("weekly wiki maintenance must refresh issue state and reconcile missed merges");
  if (!wikiWorkflows[3].includes("run: |") || !wikiWorkflows[3].includes("node scripts/wiki/merge-wiki-sync.cjs") || !wikiWorkflows[3].includes("secrets.BOT_TOKEN") || !/\n\s+WIKI_REQUIRED_CHECKS: \S/.test(wikiWorkflows[3]) || /\n\s+(?:push|pull_request|pull_request_target):/.test(wikiWorkflows[3])) errors.push("Merge wiki PRs must run the default-branch merger with BOT_TOKEN, WIKI_REQUIRED_CHECKS and no pull request trigger");
  if (!fs.readFileSync(path.join(root, "commitlint.config.cjs"), "utf8").includes("@commitlint/config-conventional")) errors.push("commitlint.config.cjs must use the standalone conventional preset");
  if (fs.existsSync(path.join(root, ".github/workflows/pr.yml")) || fs.existsSync(path.join(root, ".husky/prepare-commit-msg")) || fs.existsSync(path.join(root, ".env.example"))) errors.push("removed helper surfaces must not remain");
  if (!commitlintWorkflow.includes("run: pnpm run lint:pr")) errors.push("Commit message lint must validate the pull request body");
  const skill = fs.readFileSync(path.join(root, "SKILL.md"), "utf8");
  if (!/^---\nname: wiki\ndescription: .+\n---\n/.test(skill)) errors.push("SKILL.md frontmatter is invalid");
  if (skill.split(/\r?\n/).length > 500) errors.push("SKILL.md exceeds 500 lines");
  const metadata = fs.readFileSync(path.join(root, "agents/openai.yaml"), "utf8");
  if (!metadata.includes("$wiki") || !metadata.includes("allow_implicit_invocation: true")) errors.push("openai.yaml invocation metadata is incomplete");
  const mirrored = [
    ".github/workflows/wiki-check.yml", ".github/workflows/wiki-sync.yml", ".github/workflows/wiki-issue-sync.yml", ".github/workflows/wiki-sync-merge.yml",
    "wiki/MECHANICS.md", "scripts/wiki/merge-wiki-sync.cjs", "scripts/wiki/lib/merge-reads.cjs",
    "scripts/wiki/check.cjs", "scripts/wiki/navigate.cjs", "scripts/wiki/routing.cjs", "scripts/wiki/routing-policy.json",
    "scripts/wiki/on-merge-sync.cjs", "scripts/wiki/reconcile-merges.cjs", "scripts/wiki/pre-commit.cjs", "scripts/wiki/discover-plans.cjs", "scripts/wiki/lib/common.cjs", "scripts/wiki/lib/plans.cjs", "scripts/wiki/refresh-issue-state.cjs",
    "scripts/wiki/lib/frontmatter.cjs", "scripts/wiki/lib/github-refs.cjs", "scripts/wiki/lib/wiki-graph.cjs", "scripts/wiki/lib/retired-links.cjs", "scripts/wiki/lib/vendor/markdown-it.cjs", "scripts/wiki/lib/vendor/markdown-it-LICENSE.txt",
  ];
  for (const relative of mirrored) {
    const source = path.join(root, relative);
    const asset = path.join(root, "assets", "repository", relative);
    if (!fs.existsSync(source) || !fs.existsSync(asset) || !fs.readFileSync(source).equals(fs.readFileSync(asset))) errors.push(`root/asset mirror drift: ${relative}`);
  }
  if (process.argv.includes("--global")) {
    const canonical = path.join(os.homedir(), ".agents", "skills", "wiki");
    const claude = path.join(os.homedir(), ".claude", "skills", "wiki");
    try {
      if (fs.realpathSync(root) !== fs.realpathSync(canonical)) errors.push(`skill does not resolve from canonical path ${canonical}`);
    } catch { errors.push(`canonical skill path is missing or unreadable: ${canonical}`); }
    try {
      if (!fs.lstatSync(claude).isSymbolicLink() || fs.realpathSync(claude) !== fs.realpathSync(root)) errors.push("Claude skill link does not target the canonical skill");
    } catch { errors.push("Claude skill link is missing or unreadable"); }
  }
  if (errors.length) { errors.forEach((error) => console.error(`FAIL ${error}`)); return 2; }
  console.log(`PASS wiki skill validation: ${root}`);
  return 0;
}
if (require.main === module) process.exit(main());
module.exports = { main };
