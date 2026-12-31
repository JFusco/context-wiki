#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const SKILL = path.resolve(__dirname, "..");
const INIT = path.join(SKILL, "scripts", "init-repository.cjs");

function temp(name) { return fs.mkdtempSync(path.join(os.tmpdir(), `wiki-${name}-`)); }
function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: "utf8", ...options, env: { ...process.env, ...(options.env || {}) } });
}
function node(script, args = [], options = {}) { return run(process.execPath, [script, ...args], options); }
function init(root, args = []) { return node(INIT, ["--repo", root, ...args], { cwd: root }); }
function git(root, args) { const result = run("git", args, { cwd: root }); assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); }
function makeGit(name, remote = "") {
  const root = temp(name);
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.name", "Wiki Test"]);
  git(root, ["config", "user.email", "wiki@example.test"]);
  if (remote) git(root, ["remote", "add", "origin", remote]);
  return root;
}
function write(file, body) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); }

test("package manifest exposes Markdown-only navigation", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(SKILL, "package.json"), "utf8"));
  assert.equal(manifest.private, true);
  assert.equal(manifest.type, "commonjs");
  assert.equal(manifest.dependencies?.sigma, undefined);
  assert.equal(manifest.dependencies?.graphology, undefined);
  assert.equal(manifest.devDependencies["@commitlint/cli"], "20.5.3");
  assert.equal(manifest.devDependencies["@commitlint/config-conventional"], "20.5.3");
  assert.equal(manifest.engines.node, ">=24.14.0");
  assert.equal(manifest.scripts["graph:build"], undefined);
  assert.equal(manifest.scripts["graph:view"], undefined);
  assert.equal(manifest.scripts["verify:push"], "pnpm run validate");
  assert.equal(manifest.scripts["verify:ci"], "pnpm run test:unit && pnpm run test:tooling && pnpm run validate");
  assert.equal(manifest.scripts.commit, undefined);
  assert.equal(manifest.scripts["pr:create"], undefined);
  assert.equal(manifest.scripts.prepare, "husky");
  assert.match(fs.readFileSync(path.join(SKILL, "commitlint.config.cjs"), "utf8"), /@commitlint\/config-conventional/);
  for (const relative of [".github/pull_request_template.md", ".github/workflows/quality.yml", ".github/workflows/commitlint.yml", ".husky/commit-msg"]) {
    assert.ok(fs.existsSync(path.join(SKILL, relative)), relative);
  }
  for (const relative of [".env.example", ".github/workflows/pr.yml", ".husky/prepare-commit-msg"]) {
    assert.equal(fs.existsSync(path.join(SKILL, relative)), false, relative);
  }
  const quality = fs.readFileSync(path.join(SKILL, ".github/workflows/quality.yml"), "utf8");
  assert.match(quality, /fetch-depth: 0/);
  assert.match(quality, /run: pnpm run verify:ci/);
  assert.match(quality, /wiki\/\*\)/);
  assert.match(quality, /github\.event\.pull_request\.draft/);
  assert.doesNotMatch(quality, /run: pnpm (?:run )?validate/);
});

test("a clean pnpm fixture exposes standalone commitlint", () => {
  const root = temp("commitlint");
  for (const relative of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "commitlint.config.cjs"]) fs.copyFileSync(path.join(SKILL, relative), path.join(root, relative));
  const install = run("pnpm", ["install", "--prefer-offline", "--frozen-lockfile", "--ignore-scripts"], { cwd: root });
  assert.equal(install.status, 0, install.stderr);
  const version = run("pnpm", ["exec", "commitlint", "--version"], { cwd: root });
  assert.equal(version.status, 0, version.stderr);
  assert.match(version.stdout, /@commitlint\/cli@20\.5\.3/);
  const valid = run("pnpm", ["exec", "commitlint"], { cwd: root, input: "fix(wiki): Preserve route evidence\n" });
  const invalid = run("pnpm", ["exec", "commitlint"], { cwd: root, input: "bad title\n" });
  assert.equal(valid.status, 0, valid.stderr);
  assert.notEqual(invalid.status, 0);
});

test("global validation accepts a persistent checkout reached through discovery symlinks", () => {
  const home = temp("global-links");
  const agents = path.join(home, ".agents", "skills");
  const claude = path.join(home, ".claude", "skills");
  fs.mkdirSync(agents, { recursive: true });
  fs.mkdirSync(claude, { recursive: true });
  fs.symlinkSync(SKILL, path.join(agents, "wiki"), "dir");
  fs.symlinkSync(SKILL, path.join(claude, "wiki"), "dir");
  const result = node(path.join(SKILL, "scripts", "validate-install.cjs"), ["--global"], { cwd: SKILL, env: { HOME: home } });
  assert.equal(result.status, 0, result.stderr);
});

test("non-Git initialization is complete, valid, and idempotent", () => {
  const root = temp("nongit");
  const first = init(root);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stderr, /not a Git repository/);
  for (const relative of ["wiki/INDEX.md", "wiki/MECHANICS.md", "wiki/plans/INDEX.md", "wiki/topics", "wiki/journal", "scripts/wiki/navigate.cjs", "AGENTS.md", "CLAUDE.md"]) assert.ok(fs.existsSync(path.join(root, relative)), relative);
  assert.ok(!fs.existsSync(path.join(root, ".cursor/rules/wiki.mdc")), "wiki cursor rule should not be installed");
  for (const [name, needle] of [["AGENTS.md", "## Context wiki"], ["CLAUDE.md", "@AGENTS.md"]]) {
    assert.match(fs.readFileSync(path.join(root, name), "utf8"), new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  const agents = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8");
  assert.match(agents, /direct single-topic history or rationale/);
  assert.match(agents, /Only for a cross-page why, wiring, ownership, or impact question/);
  assert.match(agents, /Never bulk-load `wiki\/`/);
  assert.match(agents, /builds relationships directly from Markdown/);
  for (const relative of ["scripts/wiki/graph", "scripts/wiki/build-graph.cjs", "scripts/wiki/serve-graph.cjs", "wiki/connections.md"]) assert.ok(!fs.existsSync(path.join(root, relative)), relative);
  assert.match(agents, /ask one focused question/);
  assert.ok(!fs.existsSync(path.join(root, ".github")));
  const before = fs.readFileSync(path.join(root, "wiki/.wiki-kit.json"), "utf8");
  const ledger = path.join(root, "wiki/plans/INDEX.md");
  fs.appendFileSync(ledger, "\nAuthored ledger content.\n");
  const second = init(root);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(fs.readFileSync(path.join(root, "wiki/.wiki-kit.json"), "utf8"), before);
  assert.match(fs.readFileSync(ledger, "utf8"), /Authored ledger content/);
  assert.ok(!JSON.parse(before).files["wiki/plans/INDEX.md"], "the authored plan ledger must not be checksum-managed");
  assert.equal(node(path.join(root, "scripts/wiki/check.cjs"), ["--repo", root], { cwd: root }).status, 0);
});

test("standalone CLAUDE import remains byte-identical and installer-clean", () => {
  const root = temp("standalone-claude-import");
  const claude = path.join(root, "CLAUDE.md");
  write(claude, "@AGENTS.md\n");
  const first = init(root);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(fs.readFileSync(claude, "utf8"), "@AGENTS.md\n");
  const dryRun = init(root, ["--dry-run"]);
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.equal(fs.readFileSync(claude, "utf8"), "@AGENTS.md\n");
});

test("headless custom-root install adds navigation without replacing repository mechanics", () => {
  const root = makeGit("headless", "https://github.com/example/custom-wiki.git");
  const existingHook = path.join(root, ".githooks", "pre-commit");
  const existingWorkflow = path.join(root, ".github", "workflows", "owned.yml");
  const existingMechanics = path.join(root, "docs", "context", "MECHANICS.md");
  write(path.join(root, "docs/context/INDEX.md"), "# Existing context\n\n[Decision](./decision.md)\n");
  write(path.join(root, "docs/context/decision.md"), "# Decision\n\nExisting rationale.\n");
  write(existingMechanics, "# Owned mechanics\n");
  write(existingHook, "#!/usr/bin/env sh\necho owned\n");
  write(existingWorkflow, "name: Owned\n");
  git(root, ["config", "--local", "core.hooksPath", ".githooks"]);
  const result = init(root, ["--headless-navigation", "--wiki-root", "docs/context", "--github"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /preserved existing hooks, workflows, wiki mechanics, viewer, graph output, and plan ledger/);
  assert.equal(fs.readFileSync(existingHook, "utf8"), "#!/usr/bin/env sh\necho owned\n");
  assert.equal(fs.readFileSync(existingWorkflow, "utf8"), "name: Owned\n");
  assert.equal(fs.readFileSync(existingMechanics, "utf8"), "# Owned mechanics\n");
  for (const relative of ["scripts/wiki/navigate.cjs", "scripts/wiki/routing.cjs", "scripts/wiki/routing-policy.json", "scripts/wiki/lib/wiki-graph.cjs", "scripts/wiki/.navigation-kit.json"]) assert.ok(fs.existsSync(path.join(root, relative)), relative);
  for (const relative of ["scripts/wiki/build-graph.cjs", "scripts/wiki/graph", "wiki/plans/INDEX.md", ".github/workflows/wiki-check.yml"]) assert.ok(!fs.existsSync(path.join(root, relative)), relative);
  const agents = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8");
  assert.match(agents, /--wiki-root "docs\/context" --intent why/);
  assert.match(agents, /navigation only/);
  assert.match(agents, /direct single-topic history or rationale/);
  assert.match(agents, /Only for a cross-page why, wiring, ownership, or impact question/);
  assert.match(agents, /ask one focused question/);
  const route = node(path.join(root, "scripts/wiki/navigate.cjs"), ["--wiki-root", "docs/context", "--intent", "wiring", "--from", "docs/context/INDEX.md", "--to", "docs/context/decision.md"], { cwd: root });
  assert.equal(route.status, 0, route.stderr);
  assert.match(route.stdout, /2 file\(s\)/);
  assert.match(route.stdout, /docs\/context\/INDEX\.md/);
  assert.equal(init(root, ["--headless-navigation", "--wiki-root", "docs/context", "--dry-run"]).status, 0);
  assert.equal(init(root, ["--headless-navigation", "--wiki-root", "../escape"]).status, 2);
  assert.equal(init(root, ["--wiki-root", "docs/context"]).status, 2);
});

test("agents-only updates only the managed AGENTS block with deterministic dry-run codes", () => {
  const root = makeGit("agents-only", "https://github.com/example/agents-only.git");
  const agents = path.join(root, "AGENTS.md");
  const claude = path.join(root, "CLAUDE.md");
  const ownedScript = path.join(root, "scripts", "wiki", "owned.cjs");
  write(path.join(root, "wiki/INDEX.md"), "# Existing wiki\n");
  write(agents, "# Repository guidance\n");
  write(claude, "# Authored Claude shim\n\n@AGENTS.md\n");
  write(ownedScript, "module.exports = {};\n");
  const beforeClaude = fs.readFileSync(claude);
  const beforeScript = fs.readFileSync(ownedScript);

  const drift = init(root, ["--agents-only", "--headless-navigation", "--dry-run"]);
  assert.equal(drift.status, 1, drift.stderr);
  assert.equal(fs.readFileSync(agents, "utf8"), "# Repository guidance\n");

  const install = init(root, ["--agents-only", "--headless-navigation"]);
  assert.equal(install.status, 0, install.stderr);
  assert.match(install.stderr, /preserved assets, hooks, workflows, graphs, and CLAUDE\.md/);
  assert.match(fs.readFileSync(agents, "utf8"), /deterministic weighted shortest route/);
  assert.deepEqual(fs.readFileSync(claude), beforeClaude);
  assert.deepEqual(fs.readFileSync(ownedScript), beforeScript);
  for (const relative of ["wiki/.wiki-kit.json", "scripts/wiki/.navigation-kit.json", ".github/workflows/wiki-check.yml", ".githooks/pre-commit"]) {
    assert.equal(fs.existsSync(path.join(root, relative)), false, relative);
  }
  assert.equal(init(root, ["--agents-only", "--headless-navigation", "--dry-run"]).status, 0);
  assert.equal(init(root, ["--agents-only", "--github"]).status, 2);

  const customRoot = makeGit("agents-only-custom-root");
  write(path.join(customRoot, "wiki/site/INDEX.md"), "# Existing site wiki\n");
  assert.equal(init(customRoot, ["--agents-only", "--headless-navigation", "--wiki-root", "wiki/site"]).status, 0);
  const customAgents = fs.readFileSync(path.join(customRoot, "AGENTS.md"), "utf8");
  assert.match(customAgents, /--wiki-root "wiki\/site" --intent why/);
  assert.equal(fs.existsSync(path.join(customRoot, "CLAUDE.md")), false);
  assert.equal(init(customRoot, ["--agents-only", "--headless-navigation", "--wiki-root", "wiki/site", "--dry-run"]).status, 0);

  write(agents, "<!-- wiki-skill:start -->\nbroken\n");
  const malformedBefore = fs.readFileSync(agents);
  const malformed = init(root, ["--agents-only", "--headless-navigation"]);
  assert.equal(malformed.status, 2);
  assert.match(malformed.stderr, /malformed or duplicate managed markers/);
  assert.deepEqual(fs.readFileSync(agents), malformedBefore);
});

test("dry-run reports drift without writes and installer refuses symbolic-link escapes", () => {
  const dryRoot = temp("dry-run");
  const dry = init(dryRoot, ["--dry-run"]);
  assert.equal(dry.status, 1, dry.stderr);
  assert.ok(!fs.existsSync(path.join(dryRoot, "wiki")));
  const root = temp("symlink-install");
  const outside = temp("symlink-outside");
  const externalAgents = path.join(outside, "AGENTS.md"); write(externalAgents, "external\n");
  fs.symlinkSync(outside, path.join(root, "scripts"), "dir");
  fs.symlinkSync(outside, path.join(root, "wiki"), "dir");
  fs.symlinkSync(externalAgents, path.join(root, "AGENTS.md"));
  const result = init(root);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /symlink path/);
  assert.equal(fs.readFileSync(externalAgents, "utf8"), "external\n");
  assert.deepEqual(fs.readdirSync(outside).sort(), ["AGENTS.md"]);
});

test("Git initialization installs workflows and dispatches a legacy hook", () => {
  const root = makeGit("git", "git@github.com:example/wiki-fixture.git");
  const legacy = path.join(root, ".git/hooks/pre-commit");
  write(legacy, "#!/usr/bin/env sh\necho legacy\n"); fs.chmodSync(legacy, 0o755);
  const result = init(root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(root, ["config", "--local", "core.hooksPath"]), ".githooks");
  const hook = fs.readFileSync(path.join(root, ".githooks/pre-commit"), "utf8");
  assert.match(hook, /legacy_hook/); assert.match(hook, /node scripts\/wiki\/pre-commit\.cjs/);
  assert.equal(fs.readFileSync(legacy, "utf8"), "#!/usr/bin/env sh\necho legacy\n");
  for (const workflow of ["wiki-check.yml", "wiki-sync.yml", "wiki-issue-sync.yml"]) assert.ok(fs.existsSync(path.join(root, ".github/workflows", workflow)));
  const check = fs.readFileSync(path.join(root, ".github/workflows/wiki-check.yml"), "utf8");
  const sync = fs.readFileSync(path.join(root, ".github/workflows/wiki-sync.yml"), "utf8");
  const issueSync = fs.readFileSync(path.join(root, ".github/workflows/wiki-issue-sync.yml"), "utf8");
  assert.match(check, /^name: Wiki integrity$/m);
  assert.match(check, /pull_request:\n    branches: \[main\]/);
  assert.doesNotMatch(check, /\n\s+push:/);
  assert.match(check, /workflow_dispatch: \{\}/);
  assert.match(check, /jobs:\n  check:/);
  assert.match(check, /group: wiki-integrity-/);
  assert.match(check, /fetch-depth: 0/);
  assert.doesNotMatch(check, /pull-requests: read/);
  assert.equal((check.match(/node scripts\/wiki\/check\.cjs/g) || []).length, 1);
  assert.doesNotMatch(check, /pnpm|corepack|gh api/);
  assert.match(sync, /^name: Sync context wiki$/m);
  assert.match(issueSync, /^name: Sync wiki issue state$/m);
  assert.doesNotMatch(sync, /slack/i);
  for (const workflow of [check, sync, issueSync]) {
    assert.match(workflow, /node-version: "24\.14\.0"/);
    assert.doesNotMatch(workflow, /corepack|pnpm install|playwright install/i);
  }
  for (const workflow of [sync, issueSync]) {
    assert.match(workflow, /GRAPHIFY_SKIP_HOOK: "1"/);
    assert.match(workflow, /token: \$\{\{ secrets\.BOT_TOKEN \}\}/);
    assert.doesNotMatch(workflow, /persist-credentials: false/);
    assert.match(workflow, /BOT_TOKEN/);
    assert.match(workflow, /jobs:\n  sync:/);
    assert.match(workflow, /--force-with-lease/);
    assert.match(workflow, /gh api --method PATCH/);
    assert.doesNotMatch(workflow, /gh pr /);
    assert.match(workflow, /github-actions\[bot\]/);
    assert.match(workflow, /41898282\+github-actions\[bot\]@users\.noreply\.github\.com/);
  }
  assert.match(sync, /workflow_dispatch:\n    inputs:\n      pr_number:[\s\S]+since:/);
  assert.match(sync, /scripts\/wiki\/reconcile-merges\.cjs/);
  assert.match(sync, /pr_number and since are mutually exclusive/);
  assert.match(sync, /branch="bot\/wiki-sync\/\$PR_NUMBER"/);
  assert.match(sync, /bot\/wiki-maintenance/);
  assert.match(sync, /group: \$\{\{ \(inputs\.pr_number \|\| github\.event\.pull_request\.number\) && format\('wiki-sync-\{0\}', inputs\.pr_number \|\| github\.event\.pull_request\.number\) \|\| 'wiki-maintenance' \}\}/);
  assert.match(sync, /PR_NUMBER: \$\{\{ inputs\.pr_number \|\| github\.event\.pull_request\.number \|\| '' \}\}/);
  assert.match(sync, /github\.event\.pull_request\.base\.ref == github\.event\.repository\.default_branch/);
  assert.match(sync, /ref: refs\/heads\/\$\{\{ steps\.context\.outputs\.base \}\}/);
  assert.match(sync, /bot\/wiki-\*\)/);
  assert.match(issueSync, /^  group: wiki-maintenance$/m);
  assert.match(issueSync, /cron: "30 11 \* \* 1" # Mondays at 11:30 UTC/);
  assert.match(fs.readFileSync(path.join(root, "wiki/MECHANICS.md"), "utf8"), /Issue state runs Mondays at .30 11 \* \* 1./);
  assert.match(issueSync, /workflow_dispatch:\n    inputs:\n      since:/);
  assert.match(issueSync, /scripts\/wiki\/reconcile-merges\.cjs/);
  git(root, ["add", "."]);
  const committed = run("git", ["commit", "-m", "wiki bootstrap"], { cwd: root, env: { WIKI_HOME: temp("hook-home") } });
  assert.equal(committed.status, 0, committed.stderr); assert.match(`${committed.stdout}${committed.stderr}`, /legacy/);
  assert.equal(init(root, ["--no-github"]).status, 0);
  const managed = JSON.parse(fs.readFileSync(path.join(root, "wiki/.wiki-kit.json"), "utf8")).files;
  assert.ok(Object.keys(managed).some((file) => file === ".github/workflows/wiki-sync.yml"));
});

test("merge sync validates numbered and batch requests before credentialed checkout", () => {
  const root = temp("wiki-sync-context");
  const sync = fs.readFileSync(path.join(SKILL, "assets/repository/.github/workflows/wiki-sync.yml"), "utf8");
  const start = "        id: context\n        run: |\n";
  const script = sync.split(start)[1].split("\n      - name:")[0].replace(/^ {10}/gm, "");
  const bin = path.join(root, "bin");
  const gh = path.join(bin, "gh");
  const jq = path.join(bin, "jq");
  write(gh, [
    "#!/usr/bin/env node",
    'switch (process.argv.slice(2).join(" ")) {',
    '  case "api rate_limit": break;',
    '  case "api repos/example/repo --jq .default_branch // empty": console.log(process.env.WIKI_TEST_DEFAULT_BRANCH); break;',
    '  case "api repos/example/repo/pulls/42": console.log(JSON.stringify({merged_at: "2026-11-24T12:00:00Z", head: {ref: "feature/topic"}, base: {ref: process.env.WIKI_TEST_PR_BASE}})); break;',
    "  default: process.exit(1);",
    "}",
    "",
  ].join("\n"));
  write(jq, [
    "#!/usr/bin/env node",
    'const pr = JSON.parse(require("node:fs").readFileSync(0, "utf8"));',
    'const values = {".merged_at // empty": pr.merged_at ?? "", ".head.ref": pr.head.ref, ".base.ref": pr.base.ref};',
    'if (process.argv[2] !== "-r" || !Object.hasOwn(values, process.argv[3])) process.exit(1);',
    "console.log(values[process.argv[3]]);",
    "",
  ].join("\n"));
  for (const command of [gh, jq]) fs.chmodSync(command, 0o755);
  const output = path.join(root, "output");
  const env = {
    PATH: [bin, process.env.PATH].join(path.delimiter),
    GH_TOKEN: "fixture-token",
    GITHUB_REPOSITORY: "example/repo",
    GITHUB_OUTPUT: output,
    WIKI_TEST_DEFAULT_BRANCH: "trunk",
    PR_NUMBER: "42",
    SINCE: "",
  };
  const replay = (overrides) => {
    write(output, "");
    return run("bash", ["-e", "-o", "pipefail", "-c", script], { cwd: root, env: { ...env, ...overrides } });
  };
  const valid = replay({ WIKI_TEST_PR_BASE: "trunk" });
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(fs.readFileSync(output, "utf8"), "base=trunk\n");
  const otherBase = replay({ WIKI_TEST_PR_BASE: "release" });
  assert.equal(otherBase.status, 1, otherBase.stderr);
  assert.match(otherBase.stdout, /did not target the default branch/);
  assert.equal(fs.readFileSync(output, "utf8"), "");
  const batch = replay({ PR_NUMBER: "", SINCE: "2026-11-20" });
  assert.equal(batch.status, 0, batch.stderr);
  assert.equal(fs.readFileSync(output, "utf8"), "base=trunk\n");
  const noDefault = replay({ WIKI_TEST_DEFAULT_BRANCH: "", WIKI_TEST_PR_BASE: "trunk" });
  assert.equal(noDefault.status, 1, noDefault.stderr);
  assert.equal(fs.readFileSync(output, "utf8"), "");
});

test("Husky and safe custom hook paths are extended; external paths are untouched", () => {
  const huskyRoot = makeGit("husky");
  write(path.join(huskyRoot, ".husky/pre-commit"), "#!/usr/bin/env sh\necho husky\nfalse\n");
  assert.equal(init(huskyRoot).status, 0);
  const huskyHook = path.join(huskyRoot, ".husky/pre-commit");
  assert.match(fs.readFileSync(huskyHook, "utf8"), /wiki-skill:start/);
  const blocked = run(huskyHook, [], { cwd: huskyRoot, env: { WIKI_HOME: temp("hook-blocking-home") } });
  assert.equal(blocked.status, 1, "managed wiki work must not mask a preceding hook failure");
  write(huskyHook, fs.readFileSync(huskyHook, "utf8").replace("echo husky\nfalse", "echo husky\ntrue"));
  fs.unlinkSync(path.join(huskyRoot, "scripts/wiki/pre-commit.cjs"));
  const advisory = run(huskyHook, [], { cwd: huskyRoot, env: { WIKI_HOME: temp("hook-advisory-home") } });
  assert.equal(advisory.status, 0, "wiki lifecycle failures must remain advisory");
  assert.match(advisory.stderr, /warning: wiki lifecycle failed; continuing/);
  const husky9Root = makeGit("husky-9");
  write(path.join(husky9Root, ".husky/_/h"), "#!/usr/bin/env sh\nexit 0\n");
  write(path.join(husky9Root, ".husky/_/pre-commit"), "#!/usr/bin/env sh\n. \"$(dirname \"$0\")/h\"\n");
  git(husky9Root, ["config", "--local", "core.hooksPath", ".husky/_"]);
  const husky9 = init(husky9Root);
  assert.equal(husky9.status, 0, husky9.stderr);
  assert.equal(fs.readFileSync(path.join(husky9Root, ".husky/_/pre-commit"), "utf8"), "#!/usr/bin/env sh\n. \"$(dirname \"$0\")/h\"\n");
  assert.match(fs.readFileSync(path.join(husky9Root, ".husky/pre-commit"), "utf8"), /wiki-skill:start/);
  assert.match(husky9.stdout, /hook: \.husky\/pre-commit/);
  const customRoot = makeGit("custom");
  git(customRoot, ["config", "--local", "core.hooksPath", ".config/hooks"]);
  assert.equal(init(customRoot).status, 0);
  assert.ok(fs.existsSync(path.join(customRoot, ".config/hooks/pre-commit")));
  assert.match(fs.readFileSync(path.join(customRoot, ".config/hooks/pre-commit"), "utf8"), /^#!\/usr\/bin\/env sh/);
  const externalRoot = makeGit("external");
  const external = temp("hooks-outside");
  git(externalRoot, ["config", "--local", "core.hooksPath", external]);
  const result = init(externalRoot);
  assert.equal(result.status, 0);
  assert.match(result.stderr, /outside the repository/);
  assert.equal(fs.readdirSync(external).length, 0);
  const linkedRoot = makeGit("linked-hook");
  const linkedOutside = temp("linked-hook-outside");
  fs.symlinkSync(linkedOutside, path.join(linkedRoot, ".hooklink"), "dir");
  git(linkedRoot, ["config", "--local", "core.hooksPath", ".hooklink"]);
  const linked = init(linkedRoot);
  assert.equal(linked.status, 0, linked.stderr);
  assert.match(linked.stderr, /symbolic link/);
  assert.equal(fs.readdirSync(linkedOutside).length, 0);
});

test("checksum protection preserves authored files and reports a conflict", () => {
  const root = temp("conflict");
  assert.equal(init(root).status, 0);
  const index = path.join(root, "wiki/INDEX.md");
  fs.appendFileSync(index, "\nAuthored content.\n");
  const result = init(root);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /conflict: wiki\/INDEX\.md/);
  assert.match(fs.readFileSync(index, "utf8"), /Authored content/);
});

test("plan discovery handles Claude, Cursor, active and archived Codex, malformed JSONL, wrong repos, and deduplication", () => {
  const root = makeGit("discovery", "https://github.com/example/alpha.web.git");
  write(path.join(root, "src/grounded.js"), "export {};\n");
  write(path.join(root, "plans/past.md"), "# Historical repository plan\n\nChange src/grounded.js.\n");
  git(root, ["add", "."]); git(root, ["commit", "-qm", "fixture"]);
  fs.unlinkSync(path.join(root, "plans/past.md")); git(root, ["add", "-u"]); git(root, ["commit", "-qm", "remove historical plan"]);
  assert.equal(init(root).status, 0);
  const home = temp("home");
  const shared = "# Shared plan\n\nChange src/grounded.js in example/alpha.web.\n";
  write(path.join(home, ".claude/plans/shared.md"), shared);
  write(path.join(home, ".cursor/plans/private.md"), `---\nname: Private cursor plan\noverview: secret\ntodos: []\nisProject: true\n---\n\n${shared}`);
  write(path.join(home, ".codex/sessions/active.jsonl"), [
    JSON.stringify({ type: "session_meta", payload: { cwd: root } }),
    "malformed{json",
    JSON.stringify({ type: "response_item", payload: { role: "user", content: [{ text: "<proposed_plan>ignore user plan</proposed_plan>" }] } }),
    JSON.stringify({ type: "response_item", payload: { role: "assistant", content: [{ text: `<proposed_plan>${shared.trim()}</proposed_plan>` }] } }),
  ].join("\n"));
  write(path.join(home, ".codex/archived_sessions/archive.jsonl"), [
    JSON.stringify({ type: "session_meta", payload: { cwd: { malformed: true } } }),
    JSON.stringify({ type: "response_item", payload: { role: "assistant", content: [{ text: "<proposed_plan># Archived plan\\n\\nUse src/grounded.js.</proposed_plan>" }] } }),
  ].join("\n"));
  write(path.join(home, ".claude/plans/wrong.md"), "# Other\n\nOnly /unrelated/project/omega is involved.\n");
  write(path.join(root, "supplemental/override.md"), "# Override plan\n\nExplicit plans directory.\n");
  const manifestFile = path.join(root, ".git/wiki-plan-candidates.json");
  const result = node(path.join(root, "scripts/wiki/discover-plans.cjs"), ["--repo", root, "--plans-dir", "supplemental", "--json", manifestFile], { cwd: home, env: { WIKI_HOME: home } });
  assert.equal(result.status, 1, result.stderr);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  assert.equal(manifest.coverage.complete, false);
  assert.deepEqual(manifest.coverage.gaps.map(({ store, reason, detail, lines }) => [store, reason, detail, lines]), [
    ["codex sessions", "malformed", "invalid-json", [2]],
    ["codex archived_sessions", "unsupported", "working-directory", [1]],
  ]);
  assert.equal(manifest.repository.slug, "example/alpha.web");
  assert.ok(manifest.candidates.some((item) => item.sources.some((source) => source.source.includes("archived_sessions"))));
  assert.ok(manifest.candidates.some((item) => item.source_tool === "repository-history"));
  assert.ok(manifest.candidates.some((item) => item.sources.length >= 2), "duplicate body provenance retained");
  assert.ok(manifest.candidates.some((item) => item.sources.some((source) => source.tool === "cursor") && !item.body.includes("isProject:")));
  assert.ok(manifest.summary.unmatched >= 1);
  assert.ok(!manifest.candidates.some((item) => item.body.includes("ignore user plan")));
  assert.ok(manifest.candidates.some((item) => item.body.includes("Explicit plans directory")));
  assert.equal(fs.statSync(manifestFile).mode & 0o777, 0o600);
  assert.equal(node(path.join(root, "scripts/wiki/discover-plans.cjs"), ["--repo", root, "--since-days", "-1"], { cwd: root, env: { WIKI_HOME: home } }).status, 2);
});

test("plan discovery keeps the plans around an unreadable record and reports a partial result without leaking it", () => {
  const root = makeGit("partial-discovery");
  assert.equal(init(root).status, 0);
  const home = temp("partial-home");
  const id = "0199a213-81c0-7800-8aa1-bbab2a035a53";
  const session = path.join(home, `.codex/sessions/2026/01/02/rollout-2026-01-02T03-04-05-${id}.jsonl`);
  const meta = JSON.stringify({ type: "session_meta", payload: { cwd: fs.realpathSync(root) } });
  const plan = (title) => JSON.stringify({ type: "event_msg", payload: { item: { type: "Plan", text: `# ${title}\n\nBody.` } } });
  const discover = (args = []) => node(path.join(root, "scripts/wiki/discover-plans.cjs"), ["--repo", root, ...args], { cwd: root, env: { WIKI_HOME: home } });

  write(session, [meta, plan("First plan"), "", '{"type":"turn_context","payload":{}}', plan("Second plan")].join("\n"));
  const complete = discover();
  assert.equal(complete.status, 0, complete.stderr);
  assert.deepEqual(JSON.parse(complete.stdout).coverage, { complete: true, gaps: [] });

  write(session, [meta, plan("First plan"), '{"secret-token": captured', plan("Second plan")].join("\n"));
  write(path.join(home, ".codex/sessions/private-client.jsonl"), "also-captured\n");
  const partial = discover();
  assert.equal(partial.status, 1);
  const printed = JSON.parse(partial.stdout);
  assert.deepEqual(printed.candidates.map((item) => item.title).sort(), ["First plan", "Second plan"]);
  assert.ok(printed.candidates.every((item) => item.association === "matched"));
  assert.equal(printed.coverage.complete, false);
  assert.match(partial.stderr, new RegExp(`codex sessions: 2026/01/02/rollout-2026-01-02T03-04-05-${id}\\.jsonl line 3: malformed \\(invalid-json\\)`));
  assert.match(partial.stderr, /codex sessions: sha256:[a-f0-9]{12} line 1: malformed/);
  for (const report of [partial.stderr, JSON.stringify(printed.coverage)]) {
    for (const leaked of ["secret-token", "captured", "private-client", home]) assert.ok(!report.includes(leaked), leaked);
  }

  const manifestFile = path.join(root, ".git/partial.json");
  const saved = discover(["--json", manifestFile]);
  assert.equal(saved.status, 1);
  assert.match(saved.stdout, /^PARTIAL wrote 2 candidates/);
  assert.doesNotMatch(saved.stdout, /PASS/);
  assert.equal(JSON.parse(fs.readFileSync(manifestFile, "utf8")).coverage.complete, false);
  assert.equal(discover(["--json", root]).status, 2, "a failure is not reported as a partial result");

  const hook = node(path.join(root, "scripts/wiki/pre-commit.cjs"), [], { cwd: root, env: { WIKI_HOME: home } });
  assert.equal(hook.status, 0);
  assert.match(hook.stderr, /plan discovery is incomplete/);
});

test("proposedPlans keeps the last Codex plan revision per title", () => {
  const { proposedPlans } = require(path.join(SKILL, "assets/repository/scripts/wiki/lib/plans.cjs"));
  const file = path.join(temp("codex-plans"), "session.jsonl");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [
    JSON.stringify({ type: "session_meta", payload: { cwd: "/tmp/repo" } }),
    JSON.stringify({ type: "event_msg", payload: { item: { type: "Plan", text: "# Demo plan\n\nFirst draft.\n" } } }),
    JSON.stringify({ type: "event_msg", payload: { item: { type: "Plan", text: "# Demo plan\n\nFinal draft.\n" } } }),
  ].join("\n") + "\n");
  const plans = proposedPlans(file);
  assert.equal(plans.length, 1);
  assert.match(plans[0].body, /Final draft/);
});

test("audit requires evidence, archives executed bodies, keeps non-executed rows, and avoids title collisions", () => {
  const root = temp("audit"); assert.equal(init(root).status, 0);
  write(path.join(root, "wiki/topics/testing.md"), "# Testing\n");
  const bodyA = "# Same | [title]\n\nFirst body.\n"; const bodyB = "# Same | [title]\n\nSecond body.\n"; const bodyC = "# Skipped title\n\nThird body.\n";
  const hash = (body) => require("node:crypto").createHash("sha256").update(body).digest("hex");
  const manifest = { candidates: [
    { id: "a", digest: hash(bodyA), title: "Same | [title]", body: bodyA, source_tool: "claude", sources: [{ source: "claude/a" }], association: "matched" },
    { id: "b", digest: hash(bodyB), title: "Same | [title]", body: bodyB, source_tool: "cursor", sources: [{ source: "cursor/b" }], association: "matched" },
    { id: "c", digest: hash(bodyC), title: "Skipped title", body: bodyC, source_tool: "codex", sources: [{ source: "codex/c" }], association: "matched" },
  ] };
  const manifestFile = path.join(root, ".manifest.json"); write(manifestFile, JSON.stringify(manifest));
  const badAudit = path.join(root, ".bad.json"); write(badAudit, JSON.stringify({ entries: [{ id: "a", status: "implemented", evidence: [] }] }));
  assert.equal(node(path.join(root, "scripts/wiki/apply-plan-audit.cjs"), ["--manifest", manifestFile, "--audit", badAudit, "--repo", root], { cwd: root }).status, 2);
  const topiclessAudit = path.join(root, ".topicless.json"); write(topiclessAudit, JSON.stringify({ entries: [{ id: "a", status: "implemented", evidence: ["ok"], topics: [] }] }));
  const topicless = node(path.join(root, "scripts/wiki/apply-plan-audit.cjs"), ["--manifest", manifestFile, "--audit", topiclessAudit, "--repo", root], { cwd: root });
  assert.equal(topicless.status, 2); assert.match(topicless.stderr, /implemented requires at least one topic/);
  const goodAudit = path.join(root, ".good.json"); write(goodAudit, JSON.stringify({ entries: [
    { id: hash(bodyA), status: "implemented", evidence: ["test:fixture | passed"], topics: ["testing"] },
    { id: "b", status: "implemented", evidence: ["test:fixture-2"], topics: ["testing"] },
    { id: "c", status: "not-implemented", evidence: [], topics: [] },
  ] }));
  assert.equal(node(path.join(root, "scripts/wiki/apply-plan-audit.cjs"), ["--manifest", manifestFile, "--audit", goodAudit, "--repo", root], { cwd: root }).status, 0);
  const archives = fs.readdirSync(path.join(root, "wiki/plans")).filter((file) => file !== "INDEX.md");
  assert.equal(archives.length, 2);
  assert.equal(new Set(archives).size, 2);
  const archived = fs.readFileSync(path.join(root, "wiki/plans", archives[0]), "utf8");
  for (const key of ["status:", "executed:", "evidence:", "source_tool:", "source:", "topics:"]) assert.match(archived, new RegExp(key));
  const ledger = fs.readFileSync(path.join(root, "wiki/plans/INDEX.md"), "utf8");
  assert.match(ledger, /not-implemented/); assert.match(ledger, new RegExp(hash(bodyC)));
  assert.match(ledger, /Same \\| \\\[title\\\]/);
  for (const row of ledger.split(/\r?\n/).filter((line) => /^\| \d{4}-\d{2}-\d{2} /.test(line))) assert.equal(row.split(/(?<!\\)\|/).length, 7, row);
  assert.equal(node(path.join(root, "scripts/wiki/check.cjs"), ["--repo", root], { cwd: root }).status, 0);
  fs.appendFileSync(path.join(root, "wiki/plans", archives[0]), "tampered\n");
  const tampered = node(path.join(root, "scripts/wiki/check.cjs"), ["--repo", root], { cwd: root });
  assert.equal(tampered.status, 2); assert.match(tampered.stderr, /digest does not match/);
});

test("audit preflight is transactional and rejects forged digests and path-traversal dates", () => {
  const root = temp("audit-hostile"); assert.equal(init(root).status, 0);
  write(path.join(root, "wiki/topics/runtime.md"), "# Runtime\n");
  const hash = (body) => require("node:crypto").createHash("sha256").update(body).digest("hex");
  const first = "# First\n\nBody.\n"; const second = "# Second\n\nBody.\n";
  const manifest = { candidates: [
    { id: "first", digest: hash(first), title: "First", body: first, source_tool: "claude", sources: [{ source: "a" }], association: "matched" },
    { id: "second", digest: hash(second), title: "Second", body: second, source_tool: "codex", sources: [{ source: "b" }], association: "matched" },
  ] };
  const manifestFile = path.join(root, "manifest.json"); write(manifestFile, JSON.stringify(manifest));
  const auditFile = path.join(root, "audit.json"); write(auditFile, JSON.stringify({ entries: [
    { id: "first", status: "implemented", evidence: ["ok"], topics: ["runtime"] },
    { id: "second", status: "implemented", evidence: ["ok"], topics: ["runtime"], date: "../../escape" },
  ] }));
  const before = fs.readFileSync(path.join(root, "wiki/plans/INDEX.md"), "utf8");
  const result = node(path.join(root, "scripts/wiki/apply-plan-audit.cjs"), ["--manifest", manifestFile, "--audit", auditFile, "--repo", root], { cwd: root });
  assert.equal(result.status, 2); assert.match(result.stderr, /invalid date/);
  assert.equal(fs.readFileSync(path.join(root, "wiki/plans/INDEX.md"), "utf8"), before);
  assert.deepEqual(fs.readdirSync(path.join(root, "wiki/plans")), ["INDEX.md"]);
  manifest.candidates[0].digest = "0".repeat(64); write(manifestFile, JSON.stringify(manifest));
  write(auditFile, JSON.stringify({ entries: [{ id: "first", status: "implemented", evidence: ["ok"], topics: ["runtime"] }] }));
  assert.equal(node(path.join(root, "scripts/wiki/apply-plan-audit.cjs"), ["--manifest", manifestFile, "--audit", auditFile, "--repo", root], { cwd: root }).status, 2);
});

test("graph is wiki-only, byte-stable, typed, and rejects dangling relationships", () => {
  const root = temp("graph"); assert.equal(init(root).status, 0);
  write(path.join(root, "code.md"), "# Code must not be a node\n");
  write(path.join(root, "wiki/topics/runtime.md"), [
    "---", "aliases: [execution engine]", "---", "", "# Runtime", "",
    "https://github.com/Example/One/issues/7 and https://github.com/Example/Two/pull/7. Ignore https://evil.example/github.com/example/one/issues/8.",
    "", "````md", "```", "https://github.com/example/fenced/issues/9", "[missing](../topics/missing.md)", "```js", "````", "",
  ].join("\n"));
  write(path.join(root, "wiki/journal/2026-01-01-runtime.md"), "---\ntopics: [runtime]\nplans: []\n---\n\n# Runtime journal\n\nSee [mechanics](../MECHANICS.md), the non-node [code](../../code.md), [local URI](file:///etc/passwd), and ![an image](../image.png).\n");
  const check = path.join(root, "scripts/wiki/check.cjs");
  const { collect } = require(path.join(root, "scripts/wiki/lib/wiki-graph.cjs"));
  const graph = collect(root);
  assert.deepEqual(collect(root), graph);
  assert.equal(node(check, ["--repo", root], { cwd: root }).status, 0);
  const route = node(path.join(root, "scripts/wiki/navigate.cjs"), ["--repo", root, "--intent", "why", "--from", "wiki/journal/2026-01-01-runtime.md", "--to", "wiki/topics/runtime.md"], { cwd: root });
  assert.equal(route.status, 0, route.stderr);
  assert.match(route.stdout, /wiki\/topics\/runtime.md/);
  assert.ok(!fs.existsSync(path.join(root, "scripts/wiki/graph")));
  assert.equal(graph.version, 1);
  assert.equal(graph.wikiRoot, "wiki");
  assert.ok(graph.nodes.every((item) => item.id.startsWith("wiki/")));
  assert.ok(!graph.nodes.some((item) => item.id === "code.md"));
  assert.ok(new Set(graph.nodes.map((item) => item.type)).has("topic"));
  assert.ok(new Set(graph.nodes.map((item) => item.type)).has("journal"));
  const runtime = graph.nodes.find((item) => item.id === "wiki/topics/runtime.md");
  assert.ok(runtime.bytes > 0);
  assert.ok(Number.isInteger(runtime.degree));
  assert.deepEqual(runtime.aliases, ["execution engine"]);
  assert.deepEqual(runtime.githubRefs.map((item) => `${item.repository}:${item.kind}:${item.number}`), ["example/one:issue:7", "example/two:pull-request:7"]);
  write(path.join(root, "wiki/journal/broken.md"), "---\ntopics: [missing]\n---\n\n# Broken\n");
  assert.equal(node(check, ["--repo", root], { cwd: root }).status, 2);
  fs.unlinkSync(path.join(root, "wiki/journal/broken.md"));
  fs.symlinkSync(path.join(root, "code.md"), path.join(root, "wiki/topics/linked.md"));
  const linked = node(check, ["--repo", root], { cwd: root });
  assert.equal(linked.status, 2); assert.match(linked.stderr, /symbolic links are not allowed/);

});

test("archived plan repo-file links remain safe and topicless archives fail validation", () => {
  const root = temp("plan-repo-links");
  assert.equal(init(root).status, 0);
  write(path.join(root, "wiki/topics/documentation.md"), "# Documentation\n");
  const crypto = require("node:crypto");
  const body = "# Add CONTRIBUTING\n\nCreate `[CONTRIBUTING.md](CONTRIBUTING.md)` and see [mechanics](../MECHANICS.md).\n";
  const planDigest = crypto.createHash("sha256").update(body).digest("hex");
  write(path.join(root, "wiki/plans/2026-01-01-contributing.md"), [
    "---",
    'status: "implemented"',
    "executed: true",
    'evidence: ["CONTRIBUTING.md shipped"]',
    'source_tool: "repository"',
    'source: "repository:test.plan.md"',
    "topics: [documentation]",
    `digest: "${planDigest}"`,
    "---",
    "",
    body.trim(),
    "",
  ].join("\n"));
  const marker = "<!-- wiki-plan-rows -->";
  const index = fs.readFileSync(path.join(root, "wiki/plans/INDEX.md"), "utf8");
  const row = `| 2026-01-01 | [Add CONTRIBUTING](./2026-01-01-contributing.md) | implemented | CONTRIBUTING.md shipped | documentation <!-- plan:${planDigest} --> |`;
  fs.writeFileSync(path.join(root, "wiki/plans/INDEX.md"), index.replace(marker, `${row}\n${marker}`));
  const check = path.join(root, "scripts/wiki/check.cjs");
  assert.equal(node(check, ["--repo", root], { cwd: root }).status, 0);
  const graph = require(path.join(root, "scripts/wiki/lib/wiki-graph.cjs")).collect(root);
  assert.ok(graph.edges.some((edge) => edge.source.startsWith("wiki/plans/") && edge.target === "wiki/MECHANICS.md"));
  assert.ok(!graph.nodes.some((node) => node.id === "wiki/plans/CONTRIBUTING.md"));
  assert.equal(node(path.join(root, "scripts/wiki/check.cjs"), ["--repo", root], { cwd: root }).status, 0);
  const archive = path.join(root, "wiki/plans/2026-01-01-contributing.md");
  const archived = fs.readFileSync(archive, "utf8");
  write(archive, archived.replace("topics: [documentation]", "topics: [missing]"));
  const missing = node(check, ["--repo", root], { cwd: root });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /dangling topic: wiki\/plans\/2026-01-01-contributing\.md -> wiki\/topics\/missing\.md/);
  write(archive, archived.replace("topics: [documentation]", "topics: []"));
  const topicless = node(path.join(root, "scripts/wiki/check.cjs"), ["--repo", root], { cwd: root });
  assert.equal(topicless.status, 2); assert.match(topicless.stderr, /at least one topic is required/);
});

test("audit-plan-candidates drafts matched rows using git without shell format strings", () => {
  const root = makeGit("audit-draft");
  write(path.join(root, "README.md"), "# Repo\n");
  write(path.join(root, "skills/demo/SKILL.md"), "# Demo skill\n");
  git(root, ["add", "."]);
  git(root, ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "feat(demo): Add demo skill for wiki audit"]);
  assert.equal(init(root).status, 0);
  const body = "# Add demo skill\n\nUpdate `skills/demo/SKILL.md` for the demo skill.\n";
  const digest = require("node:crypto").createHash("sha256").update(body.trim() + "\n").digest("hex");
  const manifest = {
    repository: { root, tracked: ["README.md", "skills/demo/SKILL.md"] },
    candidates: [{
      id: digest.slice(0, 16),
      digest,
      title: "Add demo skill",
      body: body.trim() + "\n",
      source_tool: "cursor",
      sources: [{ tool: "cursor", source: "cursor:test.plan.md" }],
      association: "matched",
      reasons: ["tracked paths: skills/demo/SKILL.md"],
    }],
  };
  const manifestFile = path.join(root, "manifest.json");
  write(manifestFile, JSON.stringify(manifest));
  const auditFile = path.join(root, "audit.json");
  const result = node(path.join(root, "scripts/wiki/audit-plan-candidates.cjs"), ["--manifest", manifestFile, "--audit", auditFile, "--repo", root], { cwd: root });
  assert.equal(result.status, 0, result.stderr);
  const audit = JSON.parse(fs.readFileSync(auditFile, "utf8"));
  assert.equal(audit.entries.length, 1);
  assert.equal(audit.entries[0].status, "partial");
  assert.match(audit.entries[0].evidence.join(" "), /no merged PR branch/i);
});

test("audit-plan-candidates marks implemented when a merged PR branch matches", () => {
  const { audit, prEvidence } = require(path.join(SKILL, "assets/repository/scripts/wiki/audit-plan-candidates.cjs"));
  const root = makeGit("audit-branch");
  write(path.join(root, "README.md"), "# Repo\n");
  git(root, ["add", "."]);
  git(root, ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "baseline"]);
  git(root, ["checkout", "-b", "feat/demo-skill"]);
  write(path.join(root, "skills/demo/SKILL.md"), "# Demo\n");
  git(root, ["add", "."]);
  git(root, ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "feat(demo): Add demo skill"]);
  git(root, ["checkout", "main"]);
  git(root, ["merge", "--no-ff", "-m", "Merge pull request #7 from example/feat/demo-skill", "feat/demo-skill"]);
  const body = "# Add demo skill\n\nDeliver on branch feat/demo-skill for issue #7.\n";
  const digest = require("node:crypto").createHash("sha256").update(body.trim() + "\n").digest("hex");
  const manifest = {
    repository: { root, tracked: ["README.md", "skills/demo/SKILL.md"] },
    candidates: [{
      id: digest.slice(0, 16),
      digest,
      title: "Add demo skill",
      body: body.trim() + "\n",
      source_tool: "cursor",
      sources: [{ tool: "cursor", source: "cursor:feat/demo-skill.plan.md" }],
      association: "matched",
      reasons: ["tracked paths: skills/demo/SKILL.md"],
    }],
  };
  const { entries } = audit(manifest, root, { baseBranch: "main" });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].status, "implemented");
  assert.match(entries[0].evidence[0], /PR #7 branch feat\/demo-skill merge/);
  assert.match(prEvidence({ number: 7, branch: "feat/demo-skill", merge: "abc123def456" }), /PR #7 branch feat\/demo-skill merge abc123def456/);
});

test("audit-plan-candidates propagates branch evidence to sibling session plans", () => {
  const { audit, prEvidence } = require(path.join(SKILL, "assets/repository/scripts/wiki/audit-plan-candidates.cjs"));
  const root = makeGit("audit-sibling");
  write(path.join(root, "README.md"), "# Repo\n");
  git(root, ["add", "."]);
  git(root, ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "baseline"]);
  git(root, ["checkout", "-b", "feat/windows-env"]);
  write(path.join(root, ".env.example"), "TOKEN=\n");
  git(root, ["add", "."]);
  git(root, ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "feat(windows): Add env example"]);
  git(root, ["checkout", "main"]);
  git(root, ["merge", "--no-ff", "-m", "Merge pull request #12 from example/feat/windows-env", "feat/windows-env"]);
  const session = "codex:/Users/me/.codex/sessions/2026/08/20/rollout-test.jsonl";
  const issueBody = "# Create Windows credential permissions issue\n\nOpen issue #12 on branch feat/windows-env.\n";
  const implBody = "# Windows-compatible credential permissions\n\nAccept 0700 on Windows mounts.\n";
  const digest = (body) => require("node:crypto").createHash("sha256").update(body.trim() + "\n").digest("hex");
  const manifest = {
    repository: { root, tracked: ["README.md", ".env.example"] },
    candidates: [
      {
        id: digest(issueBody).slice(0, 16),
        digest: digest(issueBody),
        title: "Create Windows credential permissions issue",
        body: issueBody.trim() + "\n",
        source_tool: "codex",
        sources: [{ tool: "codex", source: session }],
        association: "matched",
        reasons: ["session cwd"],
      },
      {
        id: digest(implBody).slice(0, 16),
        digest: digest(implBody),
        title: "Windows-compatible credential permissions",
        body: implBody.trim() + "\n",
        source_tool: "codex",
        sources: [{ tool: "codex", source: session }],
        association: "matched",
        reasons: ["session cwd"],
      },
    ],
  };
  const { entries } = audit(manifest, root, { baseBranch: "main" });
  assert.equal(entries.length, 2);
  const impl = entries.find((entry) => entry.id === digest(implBody).slice(0, 16));
  assert.equal(impl.status, "implemented");
  assert.match(impl.evidence.join(" "), /PR #12 branch feat\/windows-env merge/);
});

test("audit-plan-candidates infers plan dates from delivery evidence and sources", () => {
  const { inferPlanDate } = require(path.join(SKILL, "assets/repository/scripts/wiki/lib/dates.cjs"));
  const root = makeGit("audit-dates");
  const body = "# Demo plan\n\nShip README.\n";
  const datedFile = path.join(root, "plans", "2026-04-02-demo.plan.md");
  fs.mkdirSync(path.dirname(datedFile), { recursive: true });
  write(datedFile, body);
  assert.equal(inferPlanDate(root, { sources: [{ source: datedFile }] }, [], "not-implemented"), "2026-04-02");
  const session = path.join(os.homedir(), ".codex", "sessions", "2026", "03", "09", "rollout-test.jsonl");
  assert.equal(inferPlanDate(root, { sources: [{ source: session }] }, [], "not-implemented"), "2026-03-09");
});

test("merge and issue helpers are deterministic", () => {
  const root = makeGit("helpers", "git@github.com:example/repo.git"); assert.equal(init(root).status, 0);
  const { reconcile } = require(path.join(root, "scripts/wiki/on-merge-sync.cjs"));
  const context = { schemaVersion: 1, repository: "example/repo", number: 42, title: "Add runtime", body: "Mentions https://github.com/example/ignored/issues/99. Fixes #7. Resolves example/other#7. Closes https://github.com/example/third/issues/8.", url: "https://github.com/example/repo/pull/42", mergedAt: "2026-01-02T00:00:00Z", changedPaths: ["src/__tests__/runtime.test.js"], commits: [{ hash: "abc123", subject: "Add deterministic runtime" }] };
  assert.equal(reconcile(context, root).length, 1); assert.equal(reconcile(context, root).length, 0);
  const { CLOSED_SUFFIX, issueRefs, markClosed, setIssueState } = require(path.join(root, "scripts/wiki/refresh-issue-state.cjs"));
  const issue = "https://github.com/example/repo/issues/7";
  assert.equal(issueRefs(issue).length, 1);
  assert.equal(markClosed(markClosed(issue, issue), issue), `${issue}${CLOSED_SUFFIX}`);
  assert.equal(setIssueState(`${issue}${CLOSED_SUFFIX}`, issue, "open"), issue);
  assert.equal(setIssueState(`[issue](${issue})`, issue, "closed"), `[issue](${issue})${CLOSED_SUFFIX}`);
  assert.equal(setIssueState(`[authored](${issue}) — closed`, issue, "closed"), `[authored](${issue}) — closed`);
  assert.equal(setIssueState(`[authored](${issue}) — closed`, issue, "open"), `[authored](${issue}) — closed`);
  const journal = fs.readFileSync(path.join(root, "wiki/journal/2026-01-02-pr-42-add-runtime.md"), "utf8");
  assert.match(journal, /^issue: 'https:\/\/github\.com\/example\/repo\/issues\/7'$/m);
  assert.match(journal, /^issues:\n {2}\[\n/m);
  assert.match(journal, / {4}'https:\/\/github\.com\/example\/other\/issues\/7',/);
  assert.doesNotMatch(journal, /ignored\/issues\/99/);
  assert.match(journal, /Add deterministic runtime/);
  assert.match(journal, /- `src\/__tests__\/runtime\.test\.js`/);
  assert.equal(issueRefs("https://evil.example/github.com/example/repo/issues/8").length, 0);
  assert.throws(() => reconcile({ ...context, number: "../../escape" }, root), /positive/);
  const escaped = path.join(root, ".github", "escaped.md");
  write(escaped, "# Must stay unchanged\n");
  assert.throws(() => reconcile({ ...context, changedPaths: ["wiki/journal/../../.github/escaped.md"] }, root), /normalized repository-relative/);
  assert.equal(fs.readFileSync(escaped, "utf8"), "# Must stay unchanged\n");
  assert.throws(() => reconcile({ ...context, url: "https://github.com/other/repo/pull/42" }, root), /URL must match/);
  assert.throws(() => reconcile({ ...context, commits: [{ hash: 7, subject: "bad" }] }, root), /string hash and subject/);
  assert.throws(() => reconcile({ ...context, title: 7 }, root), /title must be a string/);
  assert.throws(() => reconcile({ ...context, body: [] }, root), /body must be a string/);
  assert.throws(() => reconcile({ ...context, mergedAt: 1724400000 }, root), /parseable ISO date/);
  assert.throws(() => reconcile({ ...context, mergedAt: "not-an-iso-date" }, root), /parseable ISO date/);
  assert.throws(() => reconcile({ ...context, mergedAt: "2026" }, root), /parseable ISO date/);
  const { url: _omittedUrl, ...withoutUrl } = context;
  assert.throws(() => reconcile(withoutUrl, root), /URL must match/);
  const linkedTarget = path.join(root, ".github", "linked-journal.md");
  write(linkedTarget, "---\npr: pending\n---\n# Linked\n");
  fs.symlinkSync(linkedTarget, path.join(root, "wiki", "journal", "linked.md"));
  assert.throws(() => reconcile({ ...context, changedPaths: ["wiki/journal/linked.md"] }, root), /unsafe journal path/);
  assert.match(fs.readFileSync(linkedTarget, "utf8"), /pr: pending/);
});

test("merge reconciliation adds every closing issue to an existing journal", () => {
  const root = makeGit("merge-existing", "git@github.com:example/repo.git"); assert.equal(init(root).status, 0);
  const journal = path.join(root, "wiki/journal/existing.md");
  write(journal, "---\npr: pending\nissue: https://github.com/example/legacy/issues/1\ntopics: []\nplans: []\n---\n\n# Existing\n");
  const { reconcile } = require(path.join(root, "scripts/wiki/on-merge-sync.cjs"));
  const context = { number: 43, title: "Existing", body: "Fixes #2. Resolves example/other#2.", url: "https://github.com/example/repo/pull/43", merged_at: "2026-01-03T00:00:00Z", files: ["src/runtime.js", "wiki/journal/existing.md"], commits: [] };
  assert.deepEqual(reconcile(context, root), ["wiki/journal/existing.md"]);
  const text = fs.readFileSync(journal, "utf8");
  assert.match(text, /^pr: 'https:\/\/github\.com\/example\/repo\/pull\/43'$/m);
  assert.match(text, /^issue: 'https:\/\/github\.com\/example\/legacy\/issues\/1'$/m);
  assert.match(text, /^issues:\n {2}\[\n/m);
  assert.match(text, / {4}'https:\/\/github\.com\/example\/other\/issues\/2',/);
  assert.deepEqual(reconcile(context, root), []);
});

test("merge reconciliation ignores formatting-only historical journals", () => {
  const root = makeGit("merge-file-status", "git@github.com:example/repo.git"); assert.equal(init(root).status, 0);
  const history = path.join(root, "wiki/journal/history.md");
  const pending = path.join(root, "wiki/journal/pending.md");
  const added = path.join(root, "wiki/journal/added.md");
  const historicalText = "---\npr: https://github.com/example/repo/pull/1\nissue: https://github.com/example/repo/issues/1\ntopics: []\nplans: []\n---\n\n# History\n";
  write(history, historicalText);
  write(pending, "---\npr: pending\ntopics: []\nplans: []\n---\n\n# Pending\n");
  write(added, "---\npr: pending\ntopics: []\nplans: []\n---\n\n# Added\n");
  const { reconcile } = require(path.join(root, "scripts/wiki/on-merge-sync.cjs"));
  const context = {
    schemaVersion: 1,
    repository: "example/repo",
    number: 44,
    title: "Format and document",
    body: "Closes #102",
    url: "https://github.com/example/repo/pull/44",
    mergedAt: "2026-01-04T00:00:00Z",
    changedFiles: [
      { path: "src/runtime.js", status: "modified" },
      { path: "wiki/journal/history.md", status: "modified" },
      { path: "wiki/journal/pending.md", status: "modified" },
      { path: "wiki/journal/added.md", status: "added" },
    ],
    changedPaths: [
      "src/runtime.js",
      "wiki/journal/history.md",
      "wiki/journal/pending.md",
      "wiki/journal/added.md",
    ],
    commits: [],
  };
  assert.deepEqual(reconcile(context, root), [
    "wiki/journal/added.md",
    "wiki/journal/pending.md",
  ]);
  assert.equal(fs.readFileSync(history, "utf8"), historicalText);
  for (const journal of [pending, added]) {
    const text = fs.readFileSync(journal, "utf8");
    assert.match(text, /^pr: 'https:\/\/github\.com\/example\/repo\/pull\/44'$/m);
    assert.match(text, /issues\/102/);
  }
  assert.deepEqual(reconcile(context, root), []);
});

test("issue refresh scopes Open threads, caches lookups, and owns only its trailing marker", () => {
  const root = temp("issue-refresh"); assert.equal(init(root).status, 0);
  const modulePath = path.join(root, "scripts/wiki/refresh-issue-state.cjs");
  const { CLOSED_SUFFIX, refresh } = require(modulePath);
  const topics = path.join(root, "wiki", "topics");
  const one = "https://github.com/example/repo/issues/1";
  const two = "https://github.com/example/other/issues/2";
  const fenced = "https://github.com/example/fenced/issues/3";
  const first = path.join(topics, "first.md");
  const second = path.join(topics, "second.md");
  const outside = path.join(temp("issue-refresh-outside"), "linked.md");
  write(first, [
    "# First", "", "## Decisions", "", `- [decision](${one})`, "", "## Open threads", "",
    "```md", "## Decisions", `- [fenced](${fenced})`, "```", "",
    `- [one](${one}) and [two](${two})`, `- [authored](${two}) — closed`, "",
  ].join("\n"));
  write(second, `# Second\n\n## Open threads\n\n- [duplicate](${one})\n`);
  write(outside, `# Outside\n\n## Open threads\n\n- [linked](https://github.com/example/outside/issues/99)\n`);
  fs.symlinkSync(outside, path.join(topics, "linked.md"));
  write(path.join(topics, "third.md"), [
    "# Third", "", "## Decisions", "", "~~~md", "## Open threads", `- [fenced heading](${fenced})`, "~~~", "", `- [still a decision](${fenced})`, "",
  ].join("\n"));
  write(path.join(topics, "long-fence.md"), [
    "# Long fence", "", "## Open threads", "", "````md", "```", `- [nested](${fenced})`, "```js", "````", "",
  ].join("\n"));
  const calls = [];
  const closed = refresh(topics, (issue) => { calls.push(`${issue.repository}#${issue.number}`); return "closed"; });
  assert.deepEqual(calls, ["example/other#2", "example/repo#1"]);
  assert.doesNotMatch(fs.readFileSync(outside, "utf8"), /wiki-issue-state/);
  assert.equal(closed.warnings.length, 0);
  const closedText = fs.readFileSync(first, "utf8");
  assert.match(closedText, new RegExp(`\\[one\\]\\(${one.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\) and \\[two\\]`));
  assert.doesNotMatch(closedText, /issues\/1 — closed\)/);
  assert.doesNotMatch(closedText, /fenced\/issues\/3[^\n]*wiki-issue-state/);
  assert.match(closedText, new RegExp(`## Decisions[\\s\\S]*\\[decision\\]\\(${one.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)\\n\\n## Open threads`));
  assert.match(closedText, new RegExp(`${CLOSED_SUFFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
  const reopened = refresh(topics, (issue) => issue.number === 1 ? "open" : "closed");
  assert.ok(reopened.changes.length >= 1);
  const reopenedText = fs.readFileSync(first, "utf8");
  assert.doesNotMatch(reopenedText.split("## Open threads")[1].split("\n")[2], /wiki-issue-state:closed/);
  assert.match(reopenedText, /\[authored\][^\n]+ — closed$/m);
  const failed = refresh(topics, (issue) => { if (issue.number === 1) throw new Error("offline"); return "closed"; });
  assert.equal(failed.warnings.length, 1);
  const mixed = path.join(topics, "mixed.md");
  const mixedBody = `# Mixed\n\n## Open threads\n\n- [open](https://github.com/example/mixed/issues/4) and [unknown](https://github.com/example/mixed/issues/5)${CLOSED_SUFFIX}\n`;
  write(mixed, mixedBody);
  const uncertain = refresh(topics, (issue) => {
    if (issue.repository === "example/mixed" && issue.number === 4) return "open";
    if (issue.repository === "example/mixed" && issue.number === 5) throw new Error("offline");
    return "closed";
  });
  assert.ok(uncertain.warnings.some((warning) => /example\/mixed issue #5/.test(warning)));
  assert.equal(fs.readFileSync(mixed, "utf8"), mixedBody);
  const linkedRoot = temp("issue-refresh-linked-root");
  const externalWiki = temp("issue-refresh-external-wiki");
  write(path.join(externalWiki, "topics", "outside.md"), `# Outside\n\n## Open threads\n\n- [outside](${one})\n`);
  fs.symlinkSync(externalWiki, path.join(linkedRoot, "wiki"), "dir");
  assert.throws(() => refresh(path.join(linkedRoot, "wiki", "topics"), () => "closed", linkedRoot), /symbolic link/);
  assert.doesNotMatch(fs.readFileSync(path.join(externalWiki, "topics", "outside.md"), "utf8"), /wiki-issue-state/);
});

test("advisory pre-commit leaves the index and uncommitted wiki intact", () => {
  const root = makeGit("precommit-markdown");
  assert.equal(init(root).status, 0);
  git(root, ["add", "."]);
  git(root, ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "baseline"]);
  const topic = path.join(root, "wiki/topics/unstaged.md");
  write(topic, "# Unstaged\n");
  write(path.join(root, "code.js"), "export {};\n");
  git(root, ["add", "code.js"]);
  const result = node(path.join(root, "scripts/wiki/pre-commit.cjs"), [], { cwd: root, env: { WIKI_HOME: temp("precommit-home") } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(root, ["diff", "--cached", "--name-only"]), "code.js");
  assert.equal(fs.readFileSync(topic, "utf8"), "# Unstaged\n");
  assert.ok(!fs.existsSync(path.join(root, "scripts/wiki/graph")));
  assert.ok(!fs.existsSync(path.join(root, "wiki/connections.md")));
});

function writeLegacyOutputs(root) {
  const graph = require(path.join(root, "scripts/wiki/lib/wiki-graph.cjs")).collect(root);
  const counts = graph.counts.byType;
  const summary = [
    "# Wiki connections", "", "Generated by `node scripts/wiki/build-graph.cjs`. Do not edit by hand.", "",
    "- Indexes: " + (counts.index || 0), "- Topics: " + (counts.topic || 0),
    "- Journals: " + (counts.journal || 0), "- Plans: " + (counts.plan || 0),
    "- Relationships: " + graph.edges.length, "", "## Relationships", "",
    ...graph.edges.map((edge) => `- [${edge.source}](../${edge.source}) → [${edge.target}](../${edge.target}) (${edge.type})`),
    "",
  ].join("\n");
  const outputs = new Map([
    [path.join(root, "scripts/wiki/graph/data/graph.json"), JSON.stringify(graph, null, 2) + "\n"],
    [path.join(root, "wiki/connections.md"), summary],
  ]);
  for (const [file, bytes] of outputs) write(file, bytes);
  return outputs;
}

test("full upgrade retires exact legacy output and preserves modified output", () => {
  const root = temp("legacy-graph-upgrade");
  assert.equal(init(root).status, 0);
  const manifestFile = path.join(root, "wiki/.wiki-kit.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const oldBuild = path.join(root, "scripts/wiki/build-graph.cjs");
  const oldViewer = path.join(root, "scripts/wiki/graph/viewer/index.html");
  const output = path.join(root, "scripts/wiki/graph/data/graph.json");
  const connections = path.join(root, "wiki/connections.md");
  const sha = (bytes) => require("node:crypto").createHash("sha256").update(bytes).digest("hex");
  for (const [file, relative] of [[oldBuild, "scripts/wiki/build-graph.cjs"], [oldViewer, "scripts/wiki/graph/viewer/index.html"]]) {
    write(file, "legacy asset");
    manifest.files[relative] = sha("legacy asset");
  }
  write(manifestFile, JSON.stringify(manifest));
  const graph = require(path.join(root, "scripts/wiki/lib/wiki-graph.cjs")).collect(root);
  const exact = JSON.stringify(graph, null, 2) + "\n";
  write(output, exact);
  write(connections, "Personal notes\n");
  const guide = path.join(root, "AGENTS.md");
  write(guide, "# Existing guidance\n");
  const conflict = init(root);
  assert.equal(conflict.status, 2);
  assert.equal(fs.readFileSync(guide, "utf8"), "# Existing guidance\n");
  assert.match(conflict.stderr, /stale or modified/);
  assert.equal(fs.readFileSync(output, "utf8"), exact);
  assert.equal(fs.readFileSync(connections, "utf8"), "Personal notes\n");
  assert.ok(fs.existsSync(oldViewer));
  const linkedPage = path.join(root, "wiki/topics/linked-summary.md");
  const check = path.join(root, "scripts/wiki/check.cjs");
  const { collect } = require(path.join(root, "scripts/wiki/lib/wiki-graph.cjs"));
  const { retiredLinkCandidates } = require(path.join(root, "scripts/wiki/lib/retired-links.cjs"));
  assert.deepEqual(retiredLinkCandidates({ raw: "", body: "[[Summary]]" }), { markdown: [], obsidian: ["Summary"] });
  const links = [
    "[Summary](../connections.md)",
    "[Local](/wiki/connections.md)",
    "[[Summary]](../connections.md)",
    '[Summary](../connections.md "Details")',
    "[Summary](../connections.md 'Details')",
    "[Summary](../connections.md (Details))",
    "[Summary](<../connections.md>)",
    '[Summary](<../connections.md> "Details")',
    '[Summary](../connections.md "See \\"Relationships\\" here")',
    '[Summary](<../connections.md> "See \\"Relationships\\" here")',
    "[Summary][legacy]\n\n[legacy]: ../connections.md",
    '[Summary][legacy]\n\n[legacy]:\n  <../connections.md> "Details"',
    "[[connections]]",
    "[[connections.md#Relationships|Summary]]",
    "[[wiki/connections]]",
    "[[../connections]]",
    "Example `unclosed [Summary](../connections.md)",
    "[Summary with `code`](../connections.md)",
    '[Summary [legacy]](../connections.md "Details")',
    "> [Summary][legacy]\n>\n> [legacy]: ../connections.md",
    "[[connections\\|Summary]]",
    "- ```md\n  example\n  ```\n\n[Summary](../connections.md)",
    "- [legacy]: ../connections.md\n\n[Summary][legacy]",
    "`<!--` [Summary](../connections.md) `-->`",
    "# Example `\n[Summary](../connections.md) and `code`",
    "# Examples\n\n---\n[[connections]]",
    "```md\n> ```\n```\n\n[Summary](../connections.md)",
    "- > [legacy]: ../connections.md\n\n[Summary][legacy]",
    "```example``` [Summary](../connections.md)",
    "<!--\n```md\n-->\n\n[Summary](../connections.md)",
    "\\<!-- [Summary](../connections.md) -->",
    "Example `\n===\n[Summary](../connections.md) and `code`",
    "\\[[ is the start of [[connections\\|Summary]]",
    String.raw`[Summary](../connections\.md "Details")`,
    String.raw`[Summary](<../connections\.md> "Details")`,
    "[Summary][legacy]\n\n[legacy]: ../connections\\.md",
    "Text `example\n%%`\n\n[Summary](../connections.md)\n\n%% hidden %%",
    "Text %% hidden\n%%\n\n[Summary](../connections.md)\n\n%% hidden %%",
    "%%\nhidden\n%% [See\nsummary](../connections.md)",
    "Intro\n%%\n\nHidden\n\n%%\n\n[Summary](../connections.md)\n\n%% note %%",
    "%%\nhidden\n%% <!-- note --> [Summary](../connections.md)",
    "%%\nhidden\n%% <!-- note --> [[connections]]",
  ];
  write(linkedPage, "# Authored link\n");
  const plan = path.join(root, "historical-plan.md");
  write(plan, "# Historical references\n\n" + links.join("\n\n") + "\n");
  const archive = node(path.join(root, "scripts/wiki/archive-plan.cjs"), [
    plan, "--status", "implemented", "--evidence", "fixture", "--topic", "linked-summary", "--date", "2026-01-01",
  ], { cwd: root });
  assert.equal(archive.status, 0, archive.stderr);

  const sourceId = "wiki/topics/linked-summary.md";
  function assertBlocked(source, label) {
    const legacy = writeLegacyOutputs(root);
    const dangling = `dangling link: ${source} -> wiki/connections.md`;
    assert.ok(!collect(root).edges.some((edge) => edge.target === "wiki/connections.md"), label);
    assert.throws(() => collect(root, { rejectRetiredConnectionsLinks: true }), { message: dangling }, label);
    const invalid = node(check, [], { cwd: root });
    assert.equal(invalid.status, 2, label);
    assert.ok(invalid.stderr.includes(dangling), invalid.stderr);
    for (const args of [["--dry-run"], []]) {
      const linked = init(root, args);
      assert.equal(linked.status, 2, label);
      assert.ok(linked.stderr.includes(dangling), linked.stderr);
      for (const [file, bytes] of legacy) assert.equal(fs.readFileSync(file, "utf8"), bytes, file);
      assert.ok(fs.existsSync(oldBuild));
      assert.ok(fs.existsSync(oldViewer));
      assert.equal(fs.readFileSync(guide, "utf8"), "# Existing guidance\n");
    }
  }
  for (const link of links) {
    write(linkedPage, "# Authored link\n\n" + link + "\n");
    assertBlocked(sourceId, link);
  }
  const caseVariant = path.join(root, "wiki/Connections.md");
  const caseVariantLinks = ["[[../Connections.md]]", "[[wiki/Connections]]"];
  const caseRootLinks = ["[Summary](/Wiki/connections.md)", "[Summary](../../Wiki/connections.md)", "[[Wiki/connections]]"];
  if (fs.existsSync(caseVariant)) {
    for (const link of [...caseVariantLinks, ...caseRootLinks]) {
      write(linkedPage, "# Authored link\n\n" + link + "\n");
      assertBlocked(sourceId, link);
    }
  } else {
    write(caseVariant, "# Distinct authored note\n");
    write(linkedPage, "# Authored link\n\n" + caseVariantLinks.join("\n\n") + "\n\n[Authored](../Connections.md)\n");
    const legacy = writeLegacyOutputs(root);
    const strict = collect(root, { rejectRetiredConnectionsLinks: true });
    assert.ok(strict.edges.some((edge) => edge.source === sourceId && edge.target === "wiki/Connections.md"));
    assert.deepEqual(strict, collect(root));
    assert.equal(node(check, [], { cwd: root }).status, 0);
    assert.equal(init(root, ["--dry-run"]).status, 1);
    for (const [file, bytes] of legacy) assert.equal(fs.readFileSync(file, "utf8"), bytes, file);
    assert.equal(fs.readFileSync(caseVariant, "utf8"), "# Distinct authored note\n");
    fs.unlinkSync(caseVariant);
  }
  for (const related of ['"[[connections]]"', '"[[connections#Relationships]]"', "'Earlier # [[connections#Relationships]]'"]) {
    write(linkedPage, `---\nrelated: ${related}\n---\n# Authored property\n`);
    assertBlocked(sourceId, related);
  }
  write(linkedPage, "# Authored link\n");
  const archivedId = "wiki/plans/" + fs.readdirSync(path.join(root, "wiki/plans")).find((file) => file !== "INDEX.md");
  const archivedFile = path.join(root, archivedId);
  const archivedBody = fs.readFileSync(archivedFile, "utf8");
  writeLegacyOutputs(root);
  assert.deepEqual(collect(root, { rejectRetiredConnectionsLinks: true }), collect(root));
  write(archivedFile, archivedBody.replace("\n---\n", '\nrelated: "[[wiki/connections]]"\n---\n'));
  assertBlocked(archivedId, "archived plan property");
  write(archivedFile, archivedBody);
  write(linkedPage, [
    "---", "status: active # formerly [[connections]]", "---", "",
    "# Authored examples", "",
    "`[Summary](../connections.md)`",
    '``Example ` [Summary](<../connections.md> "Details")``',
    "`[[connections]]`",
    "`Example\n[legacy]: ../connections.md`", "",
    "\\[Summary](../connections.md)", "",
    "    [Summary](../connections.md)", "    [[connections]]", "",
    "```md", "[Summary](../connections.md)", "[[connections]]", "```", "",
    "- ```md", "  [[connections]]", "  ```", "",
    "<!-- [Summary](../connections.md) -->", "",
    "%% old [[connections]] %%", "",
    "Intro", "%%", "", "[Summary](../connections.md)", "", "%%", "",
    "%%", "", "[[connections]]", "[Summary](../connections.md)", "", "%%", "",
    "---", "    [[connections]]", "",
    "[External](https://example.test/wiki/connections.md)", "",
    "[External](//wiki/connections.md)", "",
  ].join("\n"));
  const literals = fs.readFileSync(linkedPage, "utf8");
  const literalOutputs = writeLegacyOutputs(root);
  assert.deepEqual(collect(root, { rejectRetiredConnectionsLinks: true }), collect(root));
  assert.equal(node(check, [], { cwd: root }).status, 0);
  assert.equal(init(root, ["--dry-run"]).status, 1);
  for (const [file, bytes] of literalOutputs) assert.equal(fs.readFileSync(file, "utf8"), bytes);
  const namedTopic = path.join(root, "wiki/topics/connections.md");
  write(namedTopic, "# Authored connections note\n");
  write(linkedPage, "# Authored link\n\n[[wiki/connections]]\n");
  assertBlocked(sourceId, "explicit summary link with authored sibling");
  write(linkedPage, literals + "\n[[connections]]\n");
  const legacy = writeLegacyOutputs(root);
  assert.deepEqual(collect(root, { rejectRetiredConnectionsLinks: true }), collect(root));
  assert.equal(node(check, [], { cwd: root }).status, 0);
  const dryRun = init(root, ["--dry-run"]);
  assert.equal(dryRun.status, 1, dryRun.stderr);
  for (const [file, bytes] of legacy) assert.equal(fs.readFileSync(file, "utf8"), bytes, file);
  const upgraded = init(root);
  assert.equal(upgraded.status, 0, upgraded.stderr);
  for (const file of [oldBuild, oldViewer, output, connections]) assert.ok(!fs.existsSync(file), file);
  assert.equal(fs.readFileSync(namedTopic, "utf8"), "# Authored connections note\n");
  assert.equal(init(root, ["--dry-run"]).status, 0);
  assert.equal(node(check, [], { cwd: root }).status, 0);
  write(linkedPage, "# Authored link\n\n[Connections](../connections.md)\n");
  const missing = node(check, [], { cwd: root });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /dangling link/);
  assert.doesNotThrow(() => require(path.join(root, "scripts/wiki/lib/wiki-graph.cjs")).collect(root));
  write(linkedPage, "# Authored link\n\n[[connections]]\n");
  assert.equal(node(check, [], { cwd: root }).status, 0);
  fs.unlinkSync(namedTopic);
  assert.equal(node(check, [], { cwd: root }).status, 2);
  write(linkedPage, literals);
  const nextManifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  nextManifest.files["scripts/wiki/graph/viewer/index.html"] = sha("original");
  write(manifestFile, JSON.stringify(nextManifest));
  write(oldViewer, "local edit");
  for (let attempt = 0; attempt < 2; attempt++) {
    const modified = init(root);
    assert.equal(modified.status, 2);
    assert.match(modified.stderr, /removed from kit; local modifications/);
    assert.equal(fs.readFileSync(oldViewer, "utf8"), "local edit");
  }
  fs.unlinkSync(oldViewer);
  fs.symlinkSync(path.join(root, "missing-target"), oldViewer);
  for (let attempt = 0; attempt < 2; attempt++) {
    const modified = init(root);
    assert.equal(modified.status, 2);
    assert.match(modified.stderr, /removed from kit; symlink path/);
    assert.ok(fs.lstatSync(oldViewer).isSymbolicLink());
  }
});

test("legacy graph callers must be replaceable before retiring the builder", () => {
  const root = makeGit("legacy-workflow", "https://github.com/example/wiki-fixture.git");
  assert.equal(init(root).status, 0);
  const manifestFile = path.join(root, "wiki/.wiki-kit.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const oldBuild = path.join(root, "scripts/wiki/build-graph.cjs");
  const sha = (bytes) => require("node:crypto").createHash("sha256").update(bytes).digest("hex");
  const callers = new Map([
    [".github/workflows/wiki-sync.yml", null],
    [".github/workflows/wiki-issue-sync.yml", null],
    ["scripts/wiki/check.cjs", '#!/usr/bin/env node\nrequire("node:child_process").spawnSync(process.execPath, ["scripts/wiki/build-graph.cjs", "--check"]);\n'],
    ["scripts/wiki/pre-commit.cjs", '#!/usr/bin/env node\nrequire("node:child_process").spawnSync(process.execPath, ["scripts/wiki/build-graph.cjs"]);\n'],
  ]);
  write(oldBuild, "legacy");
  manifest.files["scripts/wiki/build-graph.cjs"] = sha("legacy");
  for (const [relative, script] of callers) {
    const file = path.join(root, relative);
    const legacy = script ?? fs.readFileSync(file, "utf8").replace(
      "node scripts/wiki/check.cjs", "node scripts/wiki/build-graph.cjs\n          node scripts/wiki/check.cjs",
    );
    callers.set(relative, legacy);
    write(file, legacy);
    manifest.files[relative] = sha(legacy);
  }
  write(manifestFile, JSON.stringify(manifest));
  const guide = path.join(root, "AGENTS.md");
  const claude = path.join(root, "CLAUDE.md");
  const hook = path.join(root, ".githooks/pre-commit");
  write(guide, "# Existing guidance\n");
  write(claude, "# Existing Claude guidance\n");
  write(hook, "#!/usr/bin/env sh\n# wiki-skill:start\necho legacy\n# wiki-skill:end\n");
  const preserved = new Map([...writeLegacyOutputs(root), ...[oldBuild, manifestFile, guide, claude, hook].map(
    (file) => [file, fs.readFileSync(file, "utf8")],
  )]);
  function assertBlocked(relative, args) {
    const blocked = init(root, args);
    assert.equal(blocked.status, 2, blocked.stderr);
    assert.ok(blocked.stderr.includes(relative + " (legacy graph dependency"), blocked.stderr);
    assert.doesNotMatch(blocked.stdout, /^- /m);
    for (const [file, bytes] of preserved) assert.equal(fs.readFileSync(file, "utf8"), bytes, file);
    assert.equal(git(root, ["config", "--local", "core.hooksPath"]), ".githooks");
  }
  for (const args of [["--no-github", "--dry-run"], ["--no-github"]]) {
    assertBlocked(".github/workflows/wiki-sync.yml", args);
  }
  for (const [relative, legacy] of callers) {
    const file = path.join(root, relative);
    write(file, legacy + "\n");
    for (const args of [["--github", "--dry-run"], ["--github"]]) {
      assertBlocked(relative, args);
      for (const [caller, original] of callers) {
        assert.equal(fs.readFileSync(path.join(root, caller), "utf8"), original + (caller === relative ? "\n" : ""), caller);
      }
    }
    write(file, legacy);
  }
  const dryRun = init(root, ["--github", "--dry-run"]);
  assert.equal(dryRun.status, 1, dryRun.stderr);
  for (const [file, bytes] of preserved) assert.equal(fs.readFileSync(file, "utf8"), bytes, file);
  const upgraded = init(root, ["--github"]);
  assert.equal(upgraded.status, 0, upgraded.stderr);
  assert.equal(fs.existsSync(oldBuild), false);
  for (const relative of ["scripts/wiki/graph/data/graph.json", "wiki/connections.md"]) assert.ok(!fs.existsSync(path.join(root, relative)), relative);
  for (const relative of callers.keys()) {
    assert.deepEqual(fs.readFileSync(path.join(root, relative)), fs.readFileSync(path.join(SKILL, "assets/repository", relative)));
  }
  assert.equal(init(root, ["--no-github"]).status, 0);
});

test("wiki writer pathspec stages only authored Markdown", () => {
  const root = makeGit("wiki-writer-pathspec");
  assert.equal(init(root).status, 0);
  git(root, ["add", "."]);
  git(root, ["-c", "core.hooksPath=/dev/null", "commit", "-qm", "baseline"]);
  const paths = [":(glob)wiki/**/*.md", ":(exclude)wiki/connections.md"];
  write(path.join(root, "wiki/connections.md"), "# Retired generated page\n");
  fs.appendFileSync(path.join(root, "wiki/.wiki-kit.json"), "\n");
  assert.equal(git(root, ["status", "--porcelain", "--", ...paths]), "");
  write(path.join(root, "wiki/topics/new.md"), "# Authored page\n");
  fs.appendFileSync(path.join(root, "wiki/INDEX.md"), "\nNew note.\n");
  git(root, ["add", "--", ...paths]);
  assert.deepEqual(git(root, ["diff", "--cached", "--name-only"]).split("\n"), ["wiki/INDEX.md", "wiki/topics/new.md"]);
  for (const workflow of ["wiki-sync.yml", "wiki-issue-sync.yml"]) {
    const code = fs.readFileSync(path.join(SKILL, "assets/repository/.github/workflows", workflow), "utf8");
    assert.equal(code.split("':(glob)wiki/**/*.md' ':(exclude)wiki/connections.md'").length, 3);
  }
});

require("./unit.test.cjs");
require("./workflow-cache.test.cjs");
