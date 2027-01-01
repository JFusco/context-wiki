#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
require("./instructions.test.cjs");

const SKILL = path.resolve(__dirname, "..");
const WIKI_SCRIPTS = path.join(SKILL, "assets", "repository", "scripts", "wiki");
const common = require(path.join(WIKI_SCRIPTS, "lib", "common.cjs"));
const dates = require(path.join(WIKI_SCRIPTS, "lib", "dates.cjs"));
const frontmatter = require(path.join(WIKI_SCRIPTS, "lib", "frontmatter.cjs"));
const plans = require(path.join(WIKI_SCRIPTS, "lib", "plans.cjs"));
const github = require(path.join(WIKI_SCRIPTS, "lib", "github-refs.cjs"));
const routing = require(path.join(WIKI_SCRIPTS, "routing.cjs"));
const merges = require(path.join(WIKI_SCRIPTS, "reconcile-merges.cjs"));
const installer = require(path.join(SKILL, "scripts", "init-repository.cjs"));

function temp(t, name) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `wiki-unit-${name}-`));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function write(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

function git(root, args, env = {}) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", env: { ...process.env, ...env } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function makeGit(t, name) {
  const root = temp(t, name);
  git(root, ["init", "-q"]);
  git(root, ["config", "user.name", "Wiki Unit Test"]);
  git(root, ["config", "user.email", "wiki-unit@example.test"]);
  return root;
}

test("common normalizes hashes, slugs, and wiki paths", () => {
  assert.equal(common.digest("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(common.slugify("  Add CJS: Unit Tests!  "), "add-cjs-unit-tests");
  assert.equal(common.slugify("---"), "plan");
  assert.equal(common.slugify("a".repeat(100)), "a".repeat(72));
  assert.equal(common.slash(path.join("wiki", "topics", "runtime.md")), "wiki/topics/runtime.md");
  assert.equal(common.wikiPath("/repo", path.join("/repo", "wiki", "INDEX.md")), "wiki/INDEX.md");
});

test("common contains paths and detects symbolic-link components", (t) => {
  const root = temp(t, "common-paths");
  const outside = temp(t, "common-outside");
  write(path.join(root, "safe", "file.txt"), "safe\n");
  fs.symlinkSync(outside, path.join(root, "linked"), "dir");

  assert.equal(common.ensureInside(root, root), true);
  assert.equal(common.ensureInside(root, path.join(root, "safe", "file.txt")), true);
  assert.equal(common.ensureInside(root, path.join(root, "..", "escape.txt")), false);
  assert.equal(common.hasSymlinkComponent(root, path.join(root, "safe", "future.txt")), false);
  assert.equal(common.hasSymlinkComponent(root, path.join(root, "linked", "secret.txt")), true);
  assert.equal(common.hasSymlinkComponent(root, path.join(outside, "secret.txt")), true);
});

test("common walks deterministically and identifies substantive changes", (t) => {
  const root = temp(t, "common-walk");
  write(path.join(root, "z.txt"), "z\n");
  write(path.join(root, "nested", "a.txt"), "a\n");

  assert.deepEqual(common.walk(root), [path.join(root, "nested", "a.txt"), path.join(root, "z.txt")]);
  assert.equal(common.substantive(["wiki/INDEX.md", "scripts/wiki/check.cjs", ".github/workflows/wiki-sync.yml", "pnpm-lock.yaml", "README.md"]), false);
  assert.equal(common.substantive(["src/runtime.js"]), true);
  assert.equal(common.substantive(["AGENTS.md"]), true);
  assert.equal(common.substantive(["CLAUDE.md"]), true);
});

test("common atomicWrite sets requested bytes and mode without temporary residue", (t) => {
  const root = temp(t, "common-atomic");
  const file = path.join(root, "nested", "result.txt");
  common.atomicWrite(file, "first\n", { mode: 0o600 });

  assert.equal(fs.readFileSync(file, "utf8"), "first\n");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["result.txt"]);
});

test("common resolves Git roots and GitHub remote slugs", (t) => {
  const root = makeGit(t, "common-git");
  const nested = path.join(root, "nested");
  fs.mkdirSync(nested);
  git(root, ["remote", "add", "origin", "git@github.com:Example/Context-Wiki.git"]);

  assert.equal(common.repoRoot(nested), fs.realpathSync(root));
  assert.equal(common.remoteSlug(root), "example/context-wiki");
  git(root, ["remote", "set-url", "origin", "https://gitlab.com/example/context-wiki.git"]);
  assert.equal(common.remoteSlug(root), "");
});

test("merge reconciliation parses single, batch, and default lookback requests", () => {
  assert.deepEqual(merges.parseArgs(["--pr", "42", "--repository", "example/repo"]), {
    dryRun: false, pr: "42", repository: "example/repo", base: "main",
  });
  assert.equal(merges.parseArgs([], new Date("2026-09-25T12:00:00Z")).since, "2026-06-27");
  assert.throws(() => merges.parseArgs(["--pr", "42", "--since", "2026-09-01"]), /mutually exclusive/);
  assert.throws(() => merges.parseArgs(["--since", "2026-02-30"]), /real calendar date/);
  assert.deepEqual(merges.flattenPages([[{ number: 1 }], [{ number: 2 }]]), [{ number: 1 }, { number: 2 }]);
});

test("merge reconciliation orders merged PRs and excludes wiki bot branches", () => {
  const pulls = [
    { number: 3, merged_at: "2026-09-03T10:00:00Z", head: { ref: "feature/three" } },
    { number: 1, merged_at: "2026-08-31T10:00:00Z", head: { ref: "feature/old" } },
    { number: 2, merged_at: "2026-09-02T10:00:00Z", head: { ref: "bot/wiki-maintenance" } },
    { number: 4, merged_at: "2026-09-02T10:00:00Z", head: { ref: "feature/four" } },
  ];
  assert.deepEqual(merges.selectMergedPulls(pulls, "2026-09-01").map((pull) => pull.number), [4, 3]);
});

test("merge reconciliation preserves GitHub file status for journal attribution", () => {
  const context = merges.mergeContext(
    "example/repo",
    {
      number: 5,
      title: "Format and document",
      body: "",
      html_url: "https://github.com/example/repo/pull/5",
      merged_at: "2026-09-02T10:00:00Z",
    },
    [
      { filename: "wiki/journal/history.md", status: "modified" },
      { filename: "wiki/journal/new.md", status: "added" },
    ],
    [],
  );
  assert.deepEqual(context.changedFiles, [
    { path: "wiki/journal/history.md", status: "modified" },
    { path: "wiki/journal/new.md", status: "added" },
  ]);
});

test("batch reconciliation is idempotent, supports dry runs, and surfaces API failures", (t) => {
  const root = makeGit(t, "merge-reconcile");
  write(path.join(root, "wiki", "INDEX.md"), "# Wiki\n");
  write(path.join(root, "wiki", "journal", ".gitkeep"), "");
  const pull = {
    number: 7, title: "Add the runtime", body: "", html_url: "https://github.com/example/repo/pull/7",
    merged_at: "2026-09-02T10:00:00Z", head: { ref: "feature/runtime" },
  };
  const request = (endpoint) => {
    if (endpoint.includes("/files")) return [{ filename: "src/runtime.cjs" }];
    if (endpoint.includes("/commits")) return [{ sha: "abc123", commit: { message: "feat: add runtime\n\nBody" } }];
    if (endpoint.includes("/pulls?")) return [pull];
    throw new Error(`unexpected endpoint ${endpoint}`);
  };
  const options = { repo: root, repository: "example/repo", base: "main", since: "2026-09-01", dryRun: false, request };
  const first = merges.reconcilePulls(options);
  assert.equal(first.changed, 1);
  assert.equal(first.errors, 0);
  const created = fs.readdirSync(path.join(root, "wiki", "journal")).filter((name) => name.endsWith(".md"));
  assert.equal(created.length, 1);
  const second = merges.reconcilePulls(options);
  assert.equal(second.changed, 0);
  assert.equal(second.unchanged, 1);
  fs.unlinkSync(path.join(root, "wiki", "journal", created[0]));
  const dry = merges.reconcilePulls({ ...options, dryRun: true });
  assert.equal(dry.changed, 1);
  assert.equal(fs.readdirSync(path.join(root, "wiki", "journal")).filter((name) => name.endsWith(".md")).length, 0);
  assert.throws(() => merges.reconcilePulls({ ...options, request: (endpoint, apiOptions) => {
    if (endpoint.includes("/pulls?")) return request(endpoint, apiOptions);
    throw new Error("API unavailable");
  } }), (error) => error.summary?.errors === 1 && /failed for 1/.test(error.message));
});

test("frontmatter splits BOM-prefixed CRLF documents", () => {
  const parsed = frontmatter.splitFrontmatter("\uFEFF---\r\ntitle: \"Demo\"\r\ntopics: [\"one\", \"two\"]\r\n---\r\n# Body\r\n");
  assert.equal(frontmatter.scalar(parsed.raw, "title"), "Demo");
  assert.deepEqual(frontmatter.list(parsed.raw, "topics"), ["one", "two"]);
  assert.equal(parsed.body, "# Body\r\n");
  assert.equal(frontmatter.splitFrontmatter("\uFEFF# Plain\n").body, "# Plain\n");
});

test("frontmatter reads scalar, inline, fallback, and block lists", () => {
  const raw = [
    'a.b: "literal"',
    'topics: ["one", " two ", 3]',
    "owners:",
    '  - "alice"',
    "  - 'bob'",
    "fallback: [one, 'two']",
    "single: team",
  ].join("\n");

  assert.equal(frontmatter.scalar(raw, "a.b"), "literal");
  assert.deepEqual(frontmatter.list(raw, "topics"), ["one", "two", "3"]);
  assert.deepEqual(frontmatter.list(raw, "owners"), ["alice", "bob"]);
  assert.deepEqual(frontmatter.list(raw, "fallback"), ["one", "two"]);
  assert.deepEqual(frontmatter.list(raw, "single"), ["team"]);
  assert.deepEqual(frontmatter.list(raw, "missing"), []);
});

test("frontmatter validates duplicate and malformed bracket-list fields", () => {
  assert.deepEqual(frontmatter.frontmatterProblems("issues: []\nissues: []"), [
    'duplicate frontmatter field "issues"',
  ]);
  assert.deepEqual(frontmatter.frontmatterProblems("topics:\n  [\n    \"one\""), [
    'unterminated bracket list for "topics"',
  ]);
  assert.deepEqual(frontmatter.frontmatterProblems("  [\n  ]"), [
    "orphaned bracket list at line 1",
  ]);
  assert.deepEqual(frontmatter.list("topics:\n  [\n    \"one\",\n    \"two\"\n  ]", "topics"), ["one", "two"]);
  assert.deepEqual(frontmatter.fieldSpan("topics:\n  - one\n  - two\nissue: pending", "topics"), {
    start: 0, end: 3, kind: "dash-list", valid: true,
  });
});

test("frontmatter renders deterministic metadata and titles", () => {
  const rendered = frontmatter.render(
    { status: "implemented", executed: true, topics: ["runtime", "tests"] },
    " \n# Demo\n\nBody \n",
  );
  assert.equal(rendered, [
    "---",
    'status: "implemented"',
    "executed: true",
    'topics: ["runtime", "tests"]',
    "---",
    "",
    "# Demo",
    "",
    "Body",
    "",
  ].join("\n"));
  const parsed = frontmatter.splitFrontmatter(rendered);
  assert.equal(frontmatter.scalar(parsed.raw, "status"), "implemented");
  assert.deepEqual(frontmatter.list(parsed.raw, "topics"), ["runtime", "tests"]);
  assert.equal(frontmatter.titleFromBody(parsed.body), "Demo");
  assert.equal(frontmatter.titleFromBody("No heading\n", "Fallback"), "Fallback");
});

test("dates derives plan, session, and file modification dates", (t) => {
  const root = temp(t, "dates-files");
  const file = path.join(root, "draft.md");
  write(file, "# Draft\n");
  fs.utimesSync(file, new Date("2026-02-03T12:00:00Z"), new Date("2026-02-03T12:00:00Z"));

  assert.equal(dates.dateFromPlanBasename("/plans/2026-04-02-demo.plan.md"), "2026-04-02");
  assert.equal(dates.dateFromPlanBasename("/plans/demo.plan.md"), "");
  assert.equal(dates.dateFromSessionPath("/sessions/2026/03/09/rollout.jsonl"), "2026-03-09");
  assert.equal(dates.dateFromSessionPath("/sessions/rollout.jsonl"), "");
  assert.equal(dates.fileMtimeDate(file), "2026-02-03");
  assert.equal(dates.fileMtimeDate(path.join(root, "missing.md")), "");
  assert.deepEqual(dates.sourcePathDates(root, { sources: [{ source: file }] }), ["2026-02-03"]);
});

test("dates prefers explicit source dates and status-appropriate Git evidence", (t) => {
  const root = makeGit(t, "dates-git");
  write(path.join(root, "README.md"), "first\n");
  git(root, ["add", "README.md"]);
  git(root, ["commit", "-qm", "first"], { GIT_AUTHOR_DATE: "2026-01-02T12:00:00Z", GIT_COMMITTER_DATE: "2026-01-02T12:00:00Z" });
  const first = git(root, ["rev-parse", "HEAD"]);
  write(path.join(root, "README.md"), "second\n");
  git(root, ["add", "README.md"]);
  git(root, ["commit", "-qm", "second"], { GIT_AUTHOR_DATE: "2026-03-04T12:00:00Z", GIT_COMMITTER_DATE: "2026-03-04T12:00:00Z" });
  const second = git(root, ["rev-parse", "HEAD"]);
  const evidence = [`commit ${first}`, `PR #2 branch feat/tests merge ${second}`];
  const draft = path.join(root, "draft.md");
  write(draft, "# Draft\n");
  fs.utimesSync(draft, new Date("2026-02-03T12:00:00Z"), new Date("2026-02-03T12:00:00Z"));

  assert.deepEqual(dates.evidenceDates(root, evidence), ["2026-01-02", "2026-03-04"]);
  assert.equal(dates.inferPlanDate(root, { sources: [{ source: "/plans/2025-12-01-demo.plan.md" }] }, evidence, "implemented"), "2025-12-01");
  assert.equal(dates.inferPlanDate(root, { sources: [] }, evidence, "implemented"), "2026-03-04");
  assert.equal(dates.inferPlanDate(root, { sources: [{ source: draft }] }, evidence, "not-implemented"), "2026-02-03");
});

test("plans removes Cursor-private frontmatter without losing a useful title", () => {
  const privatePlan = "---\nname: Demo plan\noverview: private\ntodos: []\nisProject: true\n---\n\nChange things.\n";
  const headedPlan = privatePlan.replace("Change things.", "# Existing title\n\nChange things.");
  const publicPlan = "---\nowner: team\n---\n\n# Keep metadata\n";

  assert.equal(plans.cleanCursor(privatePlan), "# Demo plan\n\nChange things.\n");
  assert.equal(plans.cleanCursor(headedPlan), "# Existing title\n\nChange things.\n");
  assert.equal(plans.cleanCursor(publicPlan), publicPlan.trim() + "\n");
});

test("plans extracts only assistant plans and keeps the last titled revision", (t) => {
  const root = temp(t, "plans-jsonl");
  const file = path.join(root, "session.jsonl");
  write(file, [
    JSON.stringify({ type: "session_meta", payload: { cwd: "/repo/demo" } }),
    "malformed{json",
    JSON.stringify({ type: "response_item", payload: { role: "user", content: [{ text: "<proposed_plan># User plan\n\nIgnore.</proposed_plan>" }] } }),
    JSON.stringify({ type: "response_item", payload: { role: "assistant", content: [{ text: "<proposed_plan># Demo plan\n\nFirst.</proposed_plan>" }] } }),
    JSON.stringify({ type: "event_msg", payload: { item: { type: "Plan", text: "# Other plan\n\nOther." } } }),
    JSON.stringify({ type: "event_msg", payload: { item: { type: "Plan", text: "# Demo plan\n\nFinal." } } }),
    JSON.stringify({ type: "event_msg", payload: { message: { role: "assistant", content: [{ text: "<proposed_plan># Nested plan\n\nNested.</proposed_plan>" }] } } }),
  ].join("\n") + "\n");

  const found = plans.proposedPlans(file);
  assert.equal(found.length, 3);
  assert.equal(found.find((item) => item.body.startsWith("# Demo plan")).body, "# Demo plan\n\nFinal.\n");
  assert.ok(found.every((item) => item.cwd === "/repo/demo"));
  assert.ok(!found.some((item) => item.body.includes("User plan")));
});

test("plans reads a session log a line at a time, across chunk boundaries and line endings", (t) => {
  const root = temp(t, "plans-jsonl-large");
  const file = path.join(root, "session.jsonl");
  // Longer than one read, with a multi-byte character and a CRLF that can each straddle a boundary.
  const padding = "é".repeat(700000);
  write(file, [
    JSON.stringify({ type: "session_meta", payload: { cwd: "/repo/demo" } }),
    JSON.stringify({ type: "response_item", payload: { role: "user", content: [{ text: padding }] } }),
    JSON.stringify({ type: "event_msg", payload: { item: { type: "Plan", text: `# Long plan\n\n${padding}` } } }),
    JSON.stringify({ type: "event_msg", payload: { item: { type: "Plan", text: "# Last plan\n\nNo trailing newline." } } }),
  ].join("\r\n"));

  const found = plans.proposedPlans(file);
  assert.deepEqual(found.map((item) => item.body.split("\n")[0]), ["# Long plan", "# Last plan"]);
  assert.equal(found[0].body, `# Long plan\n\n${padding}\n`);
  assert.ok(found.every((item) => item.cwd === "/repo/demo"));
});

const planEvent = (text) => JSON.stringify({ type: "event_msg", payload: { item: { type: "Plan", text } } });
const metaEvent = (cwd) => JSON.stringify({ type: "session_meta", payload: { cwd } });

test("plans reports each record it cannot evaluate and keeps reading", (t) => {
  const file = path.join(temp(t, "plans-gaps"), "session.jsonl");
  const assistant = (content) => JSON.stringify({ type: "response_item", payload: { role: "assistant", content } });
  const tagged = (title) => `<proposed_plan># ${title}\n\nBody.</proposed_plan>`;
  write(file, Buffer.concat([
    metaEvent("/repo/one"), // 1
    planEvent("# First\n\nBody."),
    "malformed{json",
    "", "  \t\r", // blank lines are not gaps
    "null", // 6
    "[1]",
    JSON.stringify({ type: "response_item", payload: "text" }),
    JSON.stringify({ type: "compacted", payload: null }), // 9: unrelated events are not gaps
    JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "hello" } }),
    assistant([{ type: "output_text", text: tagged("Second") }, null, { type: "image" }]), // 11
    assistant([{ text: "<proposed_plan># Torn\n" }, { text: { nested: true } }, { text: "rest</proposed_plan>" }]),
    JSON.stringify({ type: "event_msg", payload: { item: { type: "Plan", text: ["# Listed"] } } }), // 13
    Buffer.from([0x22, 0xff, 0x22]),
    planEvent("# Third\n\nBody."), // 15
    '{"type":"event_msg","payload":{"item":{"type":"Plan","text":"# Cut',
  ].flatMap((line) => [Buffer.from(line), Buffer.from("\n")])));

  const gaps = [];
  const found = plans.proposedPlans(file, (gap) => gaps.push([gap.line, gap.reason, gap.detail]));
  assert.deepEqual(found.map((item) => item.body.split("\n")[0]), ["# First", "# Second", "# Third"]);
  assert.deepEqual(gaps, [
    [3, "malformed", "invalid-json"],
    [6, "unsupported", "record-shape"],
    [7, "unsupported", "record-shape"],
    [8, "unsupported", "record-shape"],
    [11, "unsupported", "message-content"],
    [12, "unsupported", "message-content"],
    [13, "unsupported", "plan-text"],
    [14, "malformed", "invalid-utf8"],
    [16, "malformed", "invalid-json"],
  ]);
});

test("plans skips a record too large to hold and resumes at the next one", (t) => {
  const file = path.join(temp(t, "plans-oversized"), "session.jsonl");
  write(file, [metaEvent("/repo/one"), planEvent("# Before"), "x".repeat(3 << 20), planEvent("# After")].join("\n"));

  const gaps = [];
  const found = plans.proposedPlans(file, (gap) => gaps.push(gap), 1 << 20);
  assert.deepEqual(found.map((item) => item.body), ["# Before\n", "# After\n"]);
  assert.deepEqual(gaps, [{ reason: "unsupported", detail: "record-too-large", line: 3 }]);
});

test("plans keeps multi-byte characters split at every offset of a read boundary", (t) => {
  const root = temp(t, "plans-split");
  const READ = 1 << 20;
  const start = planEvent("# Split 🧭").indexOf("🧭");
  // Bytes of "🧭é" before the boundary: 1 to 3 split the first character, 4 falls between them and 5 splits the second.
  for (let before = 1; before <= 5; before++) {
    const file = path.join(root, `${before}.jsonl`);
    const text = `# Split ${"a".repeat(READ - start - before)}🧭é\n\nEnd.`;
    write(file, `${planEvent(text)}\n${planEvent("# Last 計画")}`);
    assert.equal((fs.readFileSync(file)[READ] & 0xc0) === 0x80, before !== 4, "the boundary falls inside a character");
    const gaps = [];
    assert.deepEqual(plans.proposedPlans(file, (gap) => gaps.push(gap)).map((item) => item.body), [`${text}\n`, "# Last 計画\n"]);
    assert.deepEqual(gaps, []);
  }
});

test("plans follows working directory changes and keeps the latest revision of a repeated title", (t) => {
  const file = path.join(temp(t, "plans-cwd"), "session.jsonl");
  write(file, [
    metaEvent("/repo/one"), planEvent("# Shared\n\nOld."), planEvent("# Only one"),
    "malformed{json",
    metaEvent("/repo/two"), planEvent("# SHARED\n\nNew."),
    metaEvent({ path: "/repo/three" }), planEvent("# Unplaced"),
  ].join("\n"));

  const gaps = [];
  assert.deepEqual(plans.proposedPlans(file, (gap) => gaps.push([gap.line, gap.detail])), [
    { body: "# SHARED\n\nNew.\n", cwd: "/repo/two" },
    { body: "# Only one\n", cwd: "/repo/one" },
    { body: "# Unplaced\n", cwd: "" },
  ]);
  assert.deepEqual(gaps, [[4, "invalid-json"], [7, "working-directory"]]);
});

test("plans never joins or drops assistant text around a damaged part", (t) => {
  const root = temp(t, "plans-content");
  const read = (payloads) => {
    const file = path.join(root, "session.jsonl");
    write(file, payloads.map((payload) => JSON.stringify({ type: "response_item", payload: { role: "assistant", ...payload } })).join("\n"));
    const gaps = [];
    return { bodies: plans.proposedPlans(file, (gap) => gaps.push([gap.line, gap.detail])).map((item) => item.body), gaps };
  };
  const text = (value) => ({ type: "output_text", text: value });
  const valid = "<proposed_plan># Same\n\nValid.</proposed_plan>";
  const own = "<proposed_plan># Own\n\nWhole.</proposed_plan>";
  for (const hole of [{ type: "output_text" }, text(null), text(0), text(false), {}, { text: null }, { type: 7 }, null, 0, false,
    { type: "output_txt", text: null }, { type: "output_txt", text: "x" }, { type: "" }, { type: "", text: "x" }, { type: null, text: "x" }, { type: "image" }, { type: "refusal" }]) {
    assert.deepEqual(read([
      { content: [text(valid)] },
      { content: [text("<proposed_plan># Same\n"), hole, text(`Forged.</proposed_plan>\n${own}`)] },
    ]), { bodies: ["# Same\n\nValid.\n", "# Own\n\nWhole.\n"], gaps: [[2, "message-content"]] }, JSON.stringify(hole));
  }
  for (const content of [false, 0, null, undefined, {}, [text(null)]]) {
    assert.deepEqual(read([{ content }, { content: valid }]), { bodies: ["# Same\n\nValid.\n"], gaps: [[1, "message-content"]] }, JSON.stringify(content));
  }
  assert.deepEqual(read([
    { content: "" }, { content: [] }, { content: [text("")] },
    { content: [{ type: "input_image", image_url: "data:" }, { type: "input_audio", text: null }] },
    { message: { content: valid } }, { content: null, message: { content: own } },
  ]), { bodies: ["# Same\n\nValid.\n", "# Own\n\nWhole.\n"], gaps: [] });
  assert.deepEqual(read([{ content: false, message: { content: valid } }, { content: own, message: { content: 0 } }]),
    { bodies: ["# Same\n\nValid.\n", "# Own\n\nWhole.\n"], gaps: [[1, "message-content"], [2, "message-content"]] });
});

test("plans clears the working directory when an update is unusable", (t) => {
  const file = path.join(temp(t, "plans-cwd-invalid"), "session.jsonl");
  const read = (update) => {
    write(file, [metaEvent("/repo/one"), planEvent("# Before"), update, planEvent("# After"), metaEvent("/repo/two"), planEvent("# Later")].join("\n"));
    const gaps = [];
    return { cwds: plans.proposedPlans(file, (gap) => gaps.push([gap.line, gap.detail])).map((item) => item.cwd), gaps };
  };
  for (const cwd of [false, 0, null, "", " ", ".", "repo/one", [], {}, true]) {
    assert.deepEqual(read(metaEvent(cwd)), { cwds: ["/repo/one", "", "/repo/two"], gaps: [[3, "working-directory"]] }, JSON.stringify(cwd));
  }
  assert.deepEqual(read(metaEvent(undefined)), { cwds: ["/repo/one", "", "/repo/two"], gaps: [[3, "working-directory"]] }, "missing");
  assert.deepEqual(read('{"type":"session_meta","payload":null}'), { cwds: ["/repo/one", "", "/repo/two"], gaps: [[3, "record-shape"]] });
  assert.deepEqual(read(metaEvent("C:\\repo")), { cwds: ["/repo/one", "C:\\repo", "/repo/two"], gaps: [] });
});

/** Titles and gaps for one damaged or unrelated record placed between two valid plans. */
function readBetween(file, record) {
  write(file, [metaEvent("/repo/one"), planEvent("# Same\n\nValid."), JSON.stringify(record), planEvent("# After")].join("\n"));
  const gaps = [];
  const bodies = plans.proposedPlans(file, (gap) => gaps.push([gap.line, gap.reason, gap.detail])).map((item) => item.body.trim());
  assert.equal(bodies.at(-1), "# After", JSON.stringify(record));
  return { bodies: bodies.slice(0, -1), gaps };
}

test("plans reads each message by its own role and reports one it cannot classify", (t) => {
  const file = path.join(temp(t, "plans-role"), "session.jsonl");
  const content = [{ type: "output_text", text: "<proposed_plan># Same\n\nReplaced.</proposed_plan>" }];
  const response = (payload) => ({ type: "response_item", payload });
  const kept = ["# Same\n\nValid."];
  const replaced = ["# Same\n\nReplaced."];
  const role = [[3, "unsupported", "message-role"]];
  const shape = [[3, "unsupported", "record-shape"]];
  const check = (record, bodies, gaps) => assert.deepEqual(readBetween(file, record), { bodies, gaps }, JSON.stringify(record));

  for (const bad of [undefined, null, "", "asistant", 7, false, ["assistant"], {}]) {
    check(response({ type: "message", role: bad, content }), kept, role);
    check(response({ role: bad, content }), kept, role);
    check({ type: "event_msg", payload: { message: { role: bad, content } } }, kept, role);
  }
  for (const other of ["user", "system", "developer", "tool"]) {
    check(response({ type: "message", role: other, content }), kept, []);
    // The nested text belongs to someone else, so only the outer message counts.
    check(response({ role: "assistant", content: "No plan.", message: { role: other, content } }), kept, []);
    check(response({ role: "assistant", message: { role: other, content } }), kept, [[3, "unsupported", "message-content"]]);
    // An assistant reply inside someone else's message is a conflict, so it is reported and not read.
    for (const type of [undefined, "message"]) {
      check(response({ type, role: other, content: "No plan.", message: { role: "assistant", content } }), kept, shape);
      check(response({ type, role: other, message: { role: "assistant", content } }), kept, shape);
      check(response({ type, role: other, content, message: { role: "assistant", content: "No plan." } }), kept, shape);
    }
  }
  check(response({ role: "assistant", message: { role: null, content } }), kept, [...role, [3, "unsupported", "message-content"]]);
  check(response({ content, message: { role: "assistant", content: "No plan." } }), kept, role);
  check(response({ role: "assistant", content }), replaced, []);
  check(response({ role: "assistant", message: { content } }), replaced, []);
  check(response({ role: "assistant", message: { role: "assistant", content } }), replaced, []);
  check({ type: "event_msg", payload: { message: { role: "assistant", content } } }, replaced, []);
  check({ type: "event_msg", payload: { role: "assistant", content } }, replaced, []);
  // A typed message is read by its own role and content only, whatever else is nested in it.
  for (const nested of [{ role: "assistant", content }, { role: "user", content }, { role: null, content }, { content }]) {
    check(response({ type: "message", role: "user", content: "No plan.", message: nested }), kept, shape);
    check(response({ type: "message", role: "assistant", content: "No plan.", message: nested }), kept, shape);
    check(response({ type: "message", role: "assistant", content, message: { ...nested, content: "No plan." } }), replaced, shape);
  }
  // Valid records that are not messages have no role to report.
  check(response({ type: "reasoning", summary: [], content: [{ type: "reasoning_text", text: "Thinking." }] }), kept, []);
  check(response({ type: "agent_message", author: "a", recipient: "b", content: [{ type: "input_text", text: "Hi." }] }), kept, []);
  check(response({ type: "function_call", name: "shell", arguments: "{}", call_id: "1" }), kept, []);
  check({ type: "event_msg", payload: { type: "user_message", message: "Hi." } }, kept, []);
  check({ type: "compacted", payload: { message: "Summary." } }, kept, []);
});

test("plans reports a completed item or session payload it cannot identify", (t) => {
  const file = path.join(temp(t, "plans-item"), "session.jsonl");
  const check = (payload, bodies, gaps) => assert.deepEqual(readBetween(file, { type: "event_msg", payload }), { bodies, gaps }, JSON.stringify(payload));
  const kept = ["# Same\n\nValid."];
  for (const item of [undefined, null, [], [{ type: "Plan", text: "# Lost" }], "Plan", 7, false, {}, { type: null }, { type: "" }, { text: "# Lost" }]) {
    check({ type: "item_completed", item }, kept, [[3, "unsupported", "completed-item"]]);
  }
  for (const item of [null, [], {}]) check({ item }, kept, [[3, "unsupported", "completed-item"]]);
  for (const payload of [{}, { type: null }, { type: 7, message: "Hi." }]) check(payload, kept, [[3, "unsupported", "record-shape"]]);
  check({ type: "item_completed", item: { type: "Plan" } }, kept, [[3, "unsupported", "plan-text"]]);
  check({ type: "item_completed", item: { type: "Plan", text: "# Same\n\nReplaced." } }, ["# Same\n\nReplaced."], []);
  check({ type: "item_completed", item: { type: "AgentMessage", id: "1", content: [] } }, kept, []);
  check({ type: "token_count", info: null }, kept, []);
});

test("plans reports a record whose type is missing or does not fit its payload", (t) => {
  const file = path.join(temp(t, "plans-envelope"), "session.jsonl");
  const shape = [[3, "unsupported", "record-shape"]];
  const kept = ["# Same\n\nValid."];
  const check = (record, gaps) => assert.deepEqual(readBetween(file, record), { bodies: kept, gaps }, JSON.stringify(record));
  const content = [{ type: "output_text", text: "<proposed_plan># Same\n\nReplaced.</proposed_plan>" }];
  const item = { type: "Plan", text: "# Same\n\nReplaced." };
  const payloads = [{ type: "message", role: "assistant", content }, { type: "message", content }, { type: "item_completed", item }, { type: "item_completed", item: null }];

  check({}, shape);
  for (const type of [undefined, null, "", " ", 7, false, ["event_msg"], {}]) {
    for (const payload of [undefined, null, {}, ...payloads]) check({ type, payload }, shape);
  }
  // A plan payload in an envelope that does not carry it, or without one.
  for (const payload of payloads) {
    check({ type: "event_message", payload }, shape);
    check(payload, shape);
  }
  for (const payload of payloads.slice(0, 2)) check({ type: "event_msg", payload }, shape);
  check({ type: "event_msg", payload: { type: "message", role: "user", content: "Hi." } }, shape);
  check({ type: "event_msg", payload: { type: "message", message: { role: "assistant", content } } }, shape);
  check({ type: "response_item", payload: { type: "item_completed", item } }, shape);
  check({ type: "response_item", payload: { item } }, shape);
  // Named records of any other type are unrelated.
  for (const type of ["turn_context", "world_state", "token_usage_record", "future_record"]) check({ type, payload: { cwd: "/repo/one" } }, []);
  check({ type: "inter_agent_communication", payload: { author: "a", recipient: "b", content: "Hi." } }, []);
  check({ type: "realtime_item", payload: { type: "transcript_segment", role: "assistant", text: "Hi." } }, []);
});

test("plans clears the working directory when the record that may have changed it has no type", (t) => {
  const file = path.join(temp(t, "plans-envelope-cwd"), "session.jsonl");
  const cwds = (record) => {
    write(file, [metaEvent("/repo/one"), JSON.stringify(record), planEvent("# After")].join("\n"));
    return plans.proposedPlans(file).map((item) => item.cwd);
  };
  assert.deepEqual(cwds({ payload: { cwd: "/repo/two" } }), [""]);
  assert.deepEqual(cwds({ type: 7, payload: { cwd: null } }), [""]);
  assert.deepEqual(cwds({ payload: { type: "message" } }), ["/repo/one"]);
});

test("plans never reads a plan from a record of another kind", (t) => {
  const file = path.join(temp(t, "plans-misplaced"), "session.jsonl");
  const shape = [[3, "unsupported", "record-shape"]];
  const kept = ["# Same\n\nValid."];
  const replaced = ["# Same\n\nReplaced."];
  const check = (type, payload, bodies, gaps) => assert.deepEqual(readBetween(file, { type, payload }), { bodies, gaps }, JSON.stringify(payload));
  const tagged = (text) => [{ type: "output_text", text: `<proposed_plan># Same\n\n${text}</proposed_plan>` }];
  const item = { type: "Plan", text: "# Same\n\nForged." };

  // An extra item is not a completed plan.
  check("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: "Hi." }], item }, kept, shape);
  check("response_item", { role: "user", content: "Hi.", item }, kept, shape);
  check("response_item", { type: "reasoning", summary: [], item }, kept, shape);
  check("event_msg", { type: "agent_message", message: "Hi.", item }, kept, shape);
  check("event_msg", { type: "item_complete", item }, kept, shape);
  check("event_msg", { role: "user", content: "Hi.", item }, kept, shape);
  check("event_msg", { type: 7, item }, kept, shape);
  check("turn_context", { cwd: "/repo/one", item }, kept, shape);
  // Nor is an extra message an assistant reply, while the record's own plan still counts.
  check("response_item", { type: "reasoning", role: "assistant", content: tagged("Forged.") }, kept, shape);
  check("turn_context", { role: "assistant", content: tagged("Forged.") }, kept, shape);
  check("event_msg", { type: "item_completed", item: { ...item, text: "# Same\n\nReplaced." }, role: "assistant", content: tagged("Forged.") }, replaced, shape);
  check("response_item", { type: "message", role: "assistant", content: tagged("Replaced."), item }, replaced, shape);
  // Supported records, with and without a payload type.
  check("event_msg", { type: "item_completed", item: { ...item, text: "# Same\n\nReplaced." } }, replaced, []);
  check("event_msg", { item: { ...item, text: "# Same\n\nReplaced." } }, replaced, []);
  check("response_item", { type: "message", role: "assistant", content: tagged("Replaced.") }, replaced, []);
  // Valid records that use the same fields for something else.
  check("event_msg", { type: "item_started", item: { type: "Plan", id: "1", text: "" } }, kept, []);
  check("event_msg", { type: "raw_response_item", item: { type: "message", role: "assistant", content: [] } }, kept, []);
  check("response_item", { type: "message", role: "user", content: "Hi.", item: { type: "Other" } }, kept, []);
});

test("plans reports a compressed session unless its plain copy was evaluated", (t) => {
  const root = makeGit(t, "compressed-repo");
  const home = temp(t, "compressed-home");
  const previous = process.env.WIKI_HOME;
  process.env.WIKI_HOME = home;
  t.after(() => { if (previous === undefined) delete process.env.WIKI_HOME; else process.env.WIKI_HOME = previous; });
  const plain = path.join(home, ".codex", "sessions", "rollout-2026-01-02T03-04-05-0199a213-81c0-7800-8aa1-bbab2a035a53.jsonl");
  const details = (options) => plans.discover(root, [], options).coverage.gaps.map((gap) => gap.detail);
  const old = new Date(Date.now() - 10 * 86400000);
  write(`${plain}.zst`, "compressed");
  write(plain, `${metaEvent(root)}\n${planEvent("# Plain")}`);
  assert.deepEqual(details({ sinceDays: 2 }), [], "the plain copy was read");

  fs.utimesSync(plain, old, old);
  assert.deepEqual(details({ sinceDays: 2 }), ["compressed-session"], "the plain copy is outside the cutoff");
  assert.deepEqual(details(), [], "no cutoff");
  fs.utimesSync(`${plain}.zst`, old, old);
  assert.deepEqual(details({ sinceDays: 2 }), [], "neither copy is selected");

  if (process.getuid?.() !== 0 && process.platform !== "win32") {
    fs.chmodSync(plain, 0);
    assert.deepEqual(details(), ["EACCES"], "the read failure is reported once");
  }
  fs.rmSync(plain);
  fs.mkdirSync(plain);
  assert.deepEqual(details(), ["compressed-session"], "a directory is not a plain copy");
});

test("plans discovery reports unreadable and compressed sources, groups repeats, and still reads the rest", (t) => {
  const root = makeGit(t, "coverage-repo");
  const home = temp(t, "coverage-home");
  const previous = process.env.WIKI_HOME;
  process.env.WIKI_HOME = home;
  t.after(() => { if (previous === undefined) delete process.env.WIKI_HOME; else process.env.WIKI_HOME = previous; });
  const id = "0199a213-81c0-7800-8aa1-bbab2a035a53";
  const rollout = `rollout-2026-01-02T03-04-05-${id}.jsonl`;
  const sessions = path.join(home, ".codex", "sessions");
  const archived = path.join(home, ".codex", "archived_sessions");
  write(path.join(sessions, "2026", "01", "02", rollout), `${"bad{\n".repeat(25)}${metaEvent(root)}\n${planEvent("# Kept")}`);
  write(path.join(archived, `${rollout}.zst`), "compressed");
  write(path.join(sessions, "both.jsonl"), metaEvent(root));
  write(path.join(sessions, "both.jsonl.zst"), "compressed");

  const manifest = plans.discover(root);
  assert.deepEqual(manifest.candidates.map((item) => [item.title, item.association]), [["Kept", "matched"]]);
  assert.deepEqual(manifest.coverage, { complete: false, gaps: [
    { store: "codex sessions", source: `2026/01/02/${rollout}`, reason: "malformed", detail: "invalid-json", count: 25, lines: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
    { store: "codex archived_sessions", source: `${rollout}.zst`, reason: "unsupported", detail: "compressed-session", count: 1, lines: [] },
  ] });

  if (process.getuid?.() === 0 || process.platform === "win32") return; // File modes do not restrict these.
  const locked = [path.join(sessions, "locked.jsonl"), path.join(home, ".claude", "plans", "locked.md"), path.join(home, ".cursor", "plans")];
  write(locked[0], planEvent("# Hidden"));
  write(locked[1], "# Hidden\n");
  fs.mkdirSync(locked[2], { recursive: true });
  let blocked;
  try {
    for (const target of locked) fs.chmodSync(target, 0);
    blocked = plans.discover(root);
  } finally {
    for (const target of locked) fs.chmodSync(target, 0o700);
  }
  assert.deepEqual(blocked.candidates.map((item) => item.title), ["Kept"]);
  assert.deepEqual(blocked.coverage.gaps.filter((gap) => gap.reason === "unreadable").map(({ store, source, detail }) => [store, source.slice(0, 7), detail]), [
    ["claude plans", "sha256:", "EACCES"],
    ["cursor plans", ".", "EACCES"],
    ["codex sessions", "sha256:", "EACCES"],
  ]);
});

test("plans classifies repository associations by strongest available evidence", () => {
  const repo = { root: "/work/context-wiki", slug: "example/context-wiki", tracked: ["src/runtime.js", "README.md"] };

  assert.deepEqual(plans.association("No repository text.", repo.root, repo), { state: "matched", reasons: ["session cwd"] });
  assert.deepEqual(plans.association(`Change ${repo.root}/scripts.`, "", repo), { state: "matched", reasons: ["repository path"] });
  assert.deepEqual(plans.association("Update example/context-wiki.", "", repo), { state: "matched", reasons: ["GitHub repository"] });
  assert.deepEqual(plans.association("Modify src/runtime.js.", "", repo), { state: "matched", reasons: ["tracked paths: src/runtime.js"] });
  assert.deepEqual(plans.association("Work in context-wiki.", "", repo), { state: "ambiguous", reasons: ["repository basename only"] });
  assert.deepEqual(plans.association("Unrelated repository.", "", repo), { state: "unmatched", reasons: [] });
});

test("plans collapses normalized titles to the latest and then longest revision", () => {
  const timestamp = "rollout-2026-02-02T10-00-00-session.jsonl";
  const selected = { title: "demo plan", digest: "selected", body: "the longest final body\n", sources: [{ source: timestamp }] };
  const collapsed = plans.collapseByTitle([
    { title: " Demo   Plan ", digest: "old", body: "old\n", sources: [{ source: "rollout-2026-01-01T10-00-00-session.jsonl" }] },
    { title: "DEMO PLAN", digest: "new", body: "new\n", sources: [{ source: timestamp }] },
    selected,
    { title: "", digest: "untitled-a", body: "a\n", sources: [] },
    { title: "", digest: "untitled-b", body: "b\n", sources: [] },
  ]);

  assert.equal(plans.normalizeTitle(" Demo   Plan "), "demo plan");
  assert.equal(collapsed.length, 3);
  assert.ok(collapsed.includes(selected));
});

test("GitHub evidence is full-URL-only, repo-qualified, and deterministic", () => {
  const text = [
    "PR #7",
    "https://github.com/Example/Alpha/issues/7",
    "https://github.com/example/alpha/issues/7",
    "https://github.com/Example/Beta/pull/7",
    "https://evil.example/github.com/example/alpha/issues/99",
    "https://evil.example/?next=https://github.com/example/alpha/issues/100",
    "```md",
    "https://github.com/example/fenced/issues/101",
    "```",
  ].join("\n");
  assert.deepEqual(github.githubRefs(text, { repository: "Owner/Current" }), [
    { repository: "example/alpha", kind: "issue", number: 7, url: "https://github.com/example/alpha/issues/7" },
    { repository: "example/beta", kind: "pull-request", number: 7, url: "https://github.com/example/beta/pull/7" },
    { repository: "owner/current", kind: "pull-request", number: 7, url: "https://github.com/owner/current/pull/7" },
  ]);
  assert.deepEqual(github.githubRefs("issue #9"), []);
  assert.deepEqual(github.closingIssues([
    "Fixes #2, Other/Repo#2, and https://github.com/Third/Repo/issues/3.",
    "Resolves #8 & Other/Repo#9.",
    "Mentions https://github.com/ignored/repo/issues/4.",
    "```",
    "Fixes https://github.com/fenced/repo/issues/5.",
    "```",
    "~~~md",
    "Fixes https://github.com/fenced/repo/issues/6.",
    "~~~",
    "````md",
    "```",
    "Fixes https://github.com/fenced/repo/issues/7.",
    "```js",
    "````",
  ].join("\n"), "Owner/Current").map((item) => item.url), [
    "https://github.com/owner/current/issues/2",
    "https://github.com/other/repo/issues/2",
    "https://github.com/third/repo/issues/3",
    "https://github.com/owner/current/issues/8",
    "https://github.com/other/repo/issues/9",
  ]);
  assert.equal(github.normalizeRepository("https://github.com/Owner/Repo.git"), "owner/repo");
  assert.equal(github.ref("owner/repo", "issue", "9007199254740993"), null);
  assert.equal(github.normalizeGithubQuery("https://github.com/owner/repo/issues/9007199254740993?x=1"), "https://github.com/owner/repo/issues/9007199254740993?x=1");
  assert.equal(github.withoutFencedCode("````md\n```\ninside\n```js\n````\noutside"), "outside");
});

test("weighted routing is deterministic, byte-aware, and returns compact candidates", () => {
  const graph = {
    nodes: [
      { id: "wiki/a.md", label: "Start", type: "journal", aliases: [], bytes: 100, degree: 2 },
      { id: "wiki/b.md", label: "Small route", type: "topic", aliases: ["middle"], githubRefs: [{ repository: "example/repo", kind: "issue", number: 7, url: "https://github.com/example/repo/issues/7" }], bytes: 100, degree: 2 },
      { id: "wiki/e.md", label: "Evidence journal", type: "journal", aliases: [], githubRefs: [{ repository: "example/repo", kind: "issue", number: 7, url: "https://github.com/example/repo/issues/7" }], bytes: 80, degree: 0 },
      { id: "wiki/c.md", label: "Target", type: "plan", aliases: [], bytes: 200, degree: 2 },
      { id: "wiki/d.md", label: "Target", type: "plan", aliases: [], bytes: 20000, degree: 2 },
    ],
    edges: [
      { source: "wiki/a.md", target: "wiki/b.md", type: "topic" },
      { source: "wiki/b.md", target: "wiki/c.md", type: "plan" },
      { source: "wiki/a.md", target: "wiki/d.md", type: "link" },
      { source: "wiki/d.md", target: "wiki/c.md", type: "link" },
    ],
  };
  const result = routing.route(graph, { intent: "wiring", from: "wiki/a.md", to: "wiki/c.md", maxBytes: 250 });
  assert.equal(result.status, "ok");
  assert.deepEqual(result.itinerary.map((item) => item.id), ["wiki/a.md", "wiki/b.md", "wiki/c.md"]);
  assert.equal(result.totalBytes, 400);
  assert.equal(result.overBudget, true);
  assert.equal(result.routeAuthority, "wiki/a.md → wiki/c.md");
  assert.ok(result.itinerary.every((item) => item.authority && item.authority !== item.type));
  assert.match(routing.formatRoute(result), /3 file\(s\).*400 B.*exceeds 250 B[\s\S]*Authority: wiki\/a\.md → wiki\/c\.md[\s\S]*query match[\s\S]*source: wiki\/a\.md[\s\S]*Total bytes: 400 B/);
  assert.equal(routing.resolveNode(graph, "middle").node.id, "wiki/b.md");
  assert.equal(routing.resolveNode(graph, "example/repo issue #7").node.id, "wiki/e.md");
  assert.equal(routing.resolveNode(graph, "https://github.com/example/repo/issues/7?x=1#note").node.id, "wiki/e.md");
  const ambiguous = routing.resolveNode(graph, "Target");
  assert.equal(ambiguous.node, null);
  assert.deepEqual(ambiguous.candidates.map((item) => item.id), ["wiki/c.md", "wiki/d.md"]);
  const loadedPolicy = routing.loadPolicy();
  assert.deepEqual(routing.policyProblems({ ...loadedPolicy, excludedIntermediateTypes: "index" }, graph), ["excludedIntermediateTypes must be an array"]);
  assert.deepEqual(routing.policyProblems({ ...loadedPolicy, excludedIntermediateTypes: [null] }, graph), ["excludedIntermediateTypes must contain non-empty strings"]);
  assert.ok(routing.policyProblems({ ...loadedPolicy, intents: { ...loadedPolicy.intents, why: { ...loadedPolicy.intents.why, preferredSourceTypes: [null] } } }, graph).some((problem) => /non-empty string array/.test(problem)));
  assert.ok(routing.policyProblems({ ...loadedPolicy, edgeCosts: { plan: 1 } }, graph).some((problem) => /missing edge cost/.test(problem)));
});

test("installer parses supported arguments and rejects unknown flags", () => {
  assert.deepEqual(installer.parseArgs([]), { repo: process.cwd(), dryRun: false, github: "auto", wikiRoot: "wiki", headlessNavigation: false, agentsOnly: false });
  assert.deepEqual(installer.parseArgs(["--repo", "/tmp/demo", "--dry-run", "--github"]), { repo: "/tmp/demo", dryRun: true, github: "on", wikiRoot: "wiki", headlessNavigation: false, agentsOnly: false });
  assert.equal(installer.parseArgs(["--no-github"]).github, "off");
  assert.deepEqual(installer.parseArgs(["--headless-navigation", "--wiki-root", "docs/context"]), { repo: process.cwd(), dryRun: false, github: "auto", wikiRoot: "docs/context", headlessNavigation: true, agentsOnly: false });
  assert.equal(installer.parseArgs(["--agents-only"]).agentsOnly, true);
  assert.equal(installer.normalizeWikiRoot("./docs/context/"), "docs/context");
  assert.throws(() => installer.normalizeWikiRoot("../outside"), /safe repository-relative/);
  assert.equal(installer.parseArgs(["--help"]).help, true);
  assert.throws(() => installer.parseArgs(["--unknown"]), /unknown argument/);
});

test("generated agent guidance shares one deterministic route-first contract", (t) => {
  const full = installer.managedAgentsText();
  const headless = installer.managedAgentsText({ wikiRoot: "wiki", headlessNavigation: true });
  const custom = installer.managedAgentsText({ wikiRoot: "wiki/site", headlessNavigation: true });
  const required = [
    /exact current-code, file, symbol, or command question/,
    /deterministic weighted shortest route/,
    /sequentially, never speculatively in parallel/,
    /rerun with one returned exact ID/,
    /rg -n --fixed-strings/,
  ];

  for (const pattern of required) {
    assert.match(full, pattern);
    assert.match(headless, pattern);
    assert.match(custom, pattern);
  }
  assert.match(headless, /--wiki-root "wiki" --intent why/);
  assert.match(custom, /--wiki-root "wiki\/site" --intent why/);
  assert.match(custom, /rg -n --fixed-strings "<exact term>" wiki\/site\//);
  assert.equal(full.includes("navigation only"), false);
  assert.match(headless, /navigation only/);

  const root = temp(t, "installer-marker-validation");
  const file = path.join(root, "AGENTS.md");
  write(file, "<!-- wiki-skill:start -->\nmissing end\n");
  assert.match(installer.managedBlockProblem(file, "<!-- wiki-skill:start -->", "<!-- wiki-skill:end -->"), /malformed/);
  write(file, "<!-- wiki-skill:start -->\na\n<!-- wiki-skill:end -->\n<!-- wiki-skill:start -->\nb\n<!-- wiki-skill:end -->\n");
  assert.match(installer.managedBlockProblem(file, "<!-- wiki-skill:start -->", "<!-- wiki-skill:end -->"), /duplicate/);
});

test("installer resolves projects and protects path and atomic-write boundaries", (t) => {
  const root = makeGit(t, "installer-project");
  const nested = path.join(root, "nested");
  const outside = temp(t, "installer-outside");
  fs.mkdirSync(nested);
  fs.symlinkSync(outside, path.join(root, "linked"), "dir");
  const resolved = installer.resolveProject(nested);
  const executable = path.join(root, "bin", "wiki.cjs");
  installer.atomicWrite(executable, "#!/usr/bin/env node\n", 0o700);

  assert.deepEqual(resolved, { root: fs.realpathSync(root), isGit: true });
  assert.equal(installer.resolveProject(outside).isGit, false);
  assert.equal(installer.sha("abc"), common.digest("abc"));
  assert.equal(installer.isInside(root, path.join(root, "nested")), true);
  assert.equal(installer.isInside(root, path.join(root, "..", "escape")), false);
  assert.equal(installer.hasSymlinkComponent(root, path.join(root, "linked", "secret")), true);
  assert.equal(fs.statSync(executable).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(path.dirname(executable)), ["wiki.cjs"]);
});

test("installer upserts managed blocks idempotently and honors dry-run", (t) => {
  const root = temp(t, "installer-upsert");
  const file = path.join(root, "AGENTS.md");
  const dryFile = path.join(root, "CLAUDE.md");
  const start = "<!-- managed:start -->";
  const end = "<!-- managed:end -->";
  const first = `${start}\nfirst\n${end}`;
  const second = `${start}\nsecond\n${end}`;
  write(file, "# Authored\n");
  fs.chmodSync(file, 0o600);

  const created = [];
  installer.upsertBlock(file, first, start, end, false, created);
  assert.equal(fs.readFileSync(file, "utf8"), `# Authored\n\n${first}\n`);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(created.length, 1);

  const updated = [];
  installer.upsertBlock(file, second, start, end, false, updated);
  assert.equal(fs.readFileSync(file, "utf8"), `# Authored\n\n${second}\n`);
  assert.equal(updated.length, 1);

  const unchanged = [];
  installer.upsertBlock(file, second, start, end, false, unchanged);
  assert.deepEqual(unchanged, []);

  const dryRun = [];
  installer.upsertBlock(dryFile, first, start, end, true, dryRun);
  assert.equal(fs.existsSync(dryFile), false);
  assert.equal(dryRun.length, 1);
});

test("installation and update preserve project and accessibility guidance at both scopes", (t) => {
  const root = temp(t, "recipient");
  const accessibility = [
    "<!-- accessibility-standards:start -->",
    "Keep accessibility guidance.",
    "<!-- accessibility-standards:end -->",
  ].join("\n");
  const local = "# Project rules\n\n" + accessibility;
  const wiki = "<!-- wiki-skill:start -->\nOld wiki block\n<!-- wiki-skill:end -->";
  const nested = "# Component rules\n\n" + accessibility + "\n";
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
  write(path.join(root, "AGENTS.md"), local + "\n\n" + wiki + "\nKeep this footer.\n");
  write(path.join(root, "CLAUDE.md"), "@AGENTS.md\n");
  write(path.join(root, "components/AGENTS.md"), nested);
  write(path.join(root, "components/CLAUDE.md"), "@AGENTS.md\n");

  const expected = local + "\n\n" + installer.managedAgentsText({}) + "\nKeep this footer.\n";
  for (const command of ["init-repository.cjs", "update-repository.cjs", "update-repository.cjs"]) {
    const result = spawnSync(process.execPath, [path.join(__dirname, command), "--repo", root], {
      cwd: root, encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(read("AGENTS.md"), expected);
    assert.equal(read("CLAUDE.md"), "@AGENTS.md\n");
    assert.equal(read("components/AGENTS.md"), nested);
    assert.equal(read("components/CLAUDE.md"), "@AGENTS.md\n");
    const managed = Object.keys(JSON.parse(read("wiki/.wiki-kit.json")).files);
    assert.ok(managed.includes("scripts/wiki/check.cjs"));
    assert.deepEqual(managed.filter(file => /(^|\/)(AGENTS|CLAUDE)\.md$/.test(file)), []);
  }
});

test("installer preserves a standalone CLAUDE import and manages other content", (t) => {
  const root = temp(t, "installer-claude-import");
  const standalone = path.join(root, "CLAUDE.md");
  const authored = path.join(root, "AUTHORED-CLAUDE.md");
  write(standalone, "@AGENTS.md\n");
  write(authored, "# Claude-only guidance\n");

  const standaloneChanges = [];
  installer.upsertClaudeImport(standalone, false, standaloneChanges);
  assert.equal(fs.readFileSync(standalone, "utf8"), "@AGENTS.md\n");
  assert.deepEqual(standaloneChanges, []);

  const authoredChanges = [];
  installer.upsertClaudeImport(authored, false, authoredChanges);
  assert.match(fs.readFileSync(authored, "utf8"), /# Claude-only guidance\n\n<!-- wiki-skill:start -->\n@AGENTS\.md\n<!-- wiki-skill:end -->/);
  assert.equal(authoredChanges.length, 1);
});

require("./reconciliation-output.test.cjs");

const wikiMerge = require(path.join(WIKI_SCRIPTS, "merge-wiki-sync.cjs"));

const headRun = (id, name, status = "completed", conclusion = "success") => ({ id, name, status, conclusion });
function wikiMergeFixture({ pulls, files = {}, commits = {}, views = {}, checks = "Quality,Wiki integrity", comments = {}, runStatus = "queued", botId = 7, parents = {},
  headRuns = [headRun(1, "Wiki integrity"), headRun(2, "Quality")] } = {}) {
  const repository = "owner/repo", head = "b".repeat(40), calls = [];
  const view = (pull, override = {}) => ({ state: "OPEN", isDraft: false, isCrossRepository: false, headRefName: pull.head.ref, headRefOid: pull.head.sha,
    baseRefName: "main", baseRefOid: "a".repeat(40), mergeable: "MERGEABLE", title: pull.title, body: pull.body, changedFiles: 1,
    statusCheckRollup: [{ workflowName: "Wiki integrity", name: "check", status: "COMPLETED", conclusion: "SUCCESS" }, { workflowName: "Quality", name: "quality", status: "COMPLETED", conclusion: "SUCCESS" }], ...override });
  const reads = new Map();
  const gh = (...args) => {
    calls.push(args);
    const [command, target] = args;
    if (command === "api" && target === `repos/${repository}`) return "main";
    if (command === "api" && target === "user") return JSON.stringify({ id: botId });
    if (command === "api" && target === "--paginate") {
      const endpoint = args[3], number = Number(/\/(?:pulls|issues)\/(\d+)\//.exec(endpoint)?.[1]);
      if (endpoint.includes("/pulls?")) return JSON.stringify([pulls]);
      if (endpoint.includes("/files")) return JSON.stringify([files[number] ?? [{ filename: "wiki/journal/x.md" }]]);
      if (endpoint.includes("/commits")) return JSON.stringify([commits[number] ?? [{ sha: head, author: { login: "github-actions[bot]", id: 41898282 }, committer: { login: "github-actions[bot]", id: 41898282 } }]]);
      if (endpoint.includes("/comments")) return JSON.stringify([comments[number] ?? []]);
    }
    if (command === "api" && target.endsWith("/git/ref/heads/main")) return "d".repeat(40);
    if (command === "api" && /\/pulls\/\d+$/.test(target)) return JSON.stringify(parents[Number(target.split("/").at(-1))] ?? { merged_at: "2026-12-01T00:00:00Z", base: { ref: "main" }, head: { ref: "feature/x" } });
    if (command === "api" && target.endsWith("/dispatches")) return JSON.stringify({ workflow_run_id: 99 });
    if (command === "api" && target.includes("/actions/runs?head_sha=")) return JSON.stringify({ total_count: headRuns.length, workflow_runs: headRuns });
    if (command === "api" && target.includes("/actions/runs/")) return runStatus;
    if (command === "api" && args[3] === "POST") return JSON.stringify({ id: 5 });
    if (command === "pr" && target === "view") {
      const number = Number(args[2]), index = reads.get(number) ?? 0, sequence = views[number] ?? [];
      reads.set(number, index + 1);
      return JSON.stringify(view(pulls.find((pull) => pull.number === number), sequence[Math.min(index, sequence.length - 1)] ?? {}));
    }
    return "";
  };
  let elapsed = 0;
  const run = (options = {}) => wikiMerge.mergeWikiSync({ repository, checks, gh, wait: async (ms) => { elapsed += ms; }, now: () => elapsed, log: () => {}, ...options });
  const pull = (number, ref, title, body, user = botId) => ({ number, state: "open", draft: false, user: { id: user }, title, body,
    base: { ref: "main" }, head: { ref, sha: head, repo: { full_name: repository } } });
  return { run, calls, pull, head, gh };
}
const merged = (calls) => calls.filter((call) => call[0] === "pr" && call[1] === "merge");
const dispatched = (calls) => calls.filter((call) => call[0] === "api" && String(call[1]).endsWith("/dispatches"));
const numbered = (f, number = 12, source = 11, suffix = "") => f.pull(number, `bot/wiki-sync/${source}`, `docs(wiki): reconcile PR #${source}${suffix}`, `Automated, reviewable wiki reconciliation for merged PR #${source}.`);

test("wiki merger merges a green canonical PR at its qualified head, with or without the release marker", async () => {
  const f = wikiMergeFixture({ pulls: [] });
  const pulls = [numbered(f, 12, 11), numbered(f, 14, 13, " [skip release]")];
  const g = wikiMergeFixture({ pulls: pulls.map((pull) => ({ ...pull })) });
  assert.deepEqual(await g.run(), [{ number: 12, outcome: "merged" }, { number: 14, outcome: "merged" }]);
  assert.deepEqual(merged(g.calls).map((call) => call.slice(2)), [["12", "--repo", "owner/repo", "--merge", "--match-head-commit", g.head], ["14", "--repo", "owner/repo", "--merge", "--match-head-commit", g.head]]);
});

test("wiki merger leaves PRs that are not canonical wiki output", async () => {
  const f = wikiMergeFixture({ pulls: [] });
  const linked = { ...numbered(f, 1, 9), body: "Automated, reviewable wiki reconciliation for merged PR #9.\n\nCloses #10" };
  const foreign = { ...numbered(f, 2, 8), user: { id: 3 } };
  const extra = numbered(f, 3, 7), human = numbered(f, 4, 6), oddGraph = numbered(f, 5, 4);
  const g = wikiMergeFixture({ pulls: [linked, foreign, extra, human, oddGraph],
    files: { 3: [{ filename: "wiki/journal/x.md" }, { filename: "package.json" }], 5: [{ filename: "scripts/graph/data/graph.json" }] },
    commits: { 4: [{ sha: "b".repeat(40), author: { login: "someone", id: 1 }, committer: { login: "web-flow", id: 19864447 } }] } });
  assert.deepEqual((await g.run()).map((result) => result.outcome), Array(5).fill("not canonical"));
  assert.equal(merged(g.calls).length, 0);
  const parents = wikiMergeFixture({ pulls: [numbered(f, 1, 9), numbered(f, 2, 8), numbered(f, 3, 7)],
    parents: { 9: { merged_at: null, base: { ref: "main" }, head: { ref: "a" } }, 8: { merged_at: "x", base: { ref: "release" }, head: { ref: "a" } }, 7: { merged_at: "x", base: { ref: "main" }, head: { ref: "bot/wiki-sync/6" } } } });
  assert.deepEqual((await parents.run()).map((result) => result.outcome), Array(3).fill("not canonical"));
  assert.equal(merged(parents.calls).length, 0);
});

test("wiki merger merges nothing until its workflow names the required checks", async () => {
  const f = wikiMergeFixture({ pulls: [] });
  for (const checks of ["", " , "]) {
    const g = wikiMergeFixture({ pulls: [numbered(f)], checks });
    // It decides before any GitHub read, so a failing token still logs why nothing merged.
    assert.deepEqual(await g.run({ gh: (...args) => { g.calls.push(args); throw new Error("no access"); } }), []);
    assert.equal(g.calls.length, 0);
  }
  assert.deepEqual(wikiMerge.requiredChecks(" Quality, Commit message lint ,,Quality"), ["Quality", "Commit message lint"]);
});

test("wiki merger refuses retired generated output", async () => {
  const f = wikiMergeFixture({ pulls: [] });
  for (const filename of ["scripts/wiki/graph/data/graph.json", "wiki/connections.md"]) {
    const g = wikiMergeFixture({ pulls: [numbered(f, 5, 4)], files: { 5: [{ filename }] } });
    assert.deepEqual(await g.run(), [{ number: 5, outcome: "not canonical" }]);
    assert.equal(merged(g.calls).length, 0);
  }
});

test("wiki merger waits for every check its workflow requires and refuses a failed one", async () => {
  const f = wikiMergeFixture({ pulls: [] });
  const missing = wikiMergeFixture({ pulls: [numbered(f)], checks: "Quality,Commit message lint,Wiki integrity" });
  // A named check that never reports fails the run, so a wrong WIKI_REQUIRED_CHECKS is seen; one still running only waits.
  assert.deepEqual(await missing.run(), [{ number: 12, outcome: "required check missing" }]);
  assert.equal(wikiMerge.failed([{ outcome: "required check missing" }]), true);
  assert.equal(wikiMerge.failed([{ outcome: "timed out" }]), false);
  const red = wikiMergeFixture({ pulls: [numbered(f)], views: { 12: [{ statusCheckRollup: [{ workflowName: "Wiki integrity", name: "check", status: "COMPLETED", conclusion: "SUCCESS" }, { workflowName: "Quality", name: "quality", status: "COMPLETED", conclusion: "FAILURE" }] }] } });
  assert.deepEqual(await red.run(), [{ number: 12, outcome: "checks failed" }]);
  const noIntegrity = wikiMergeFixture({ pulls: [numbered(f)], views: { 12: [{ statusCheckRollup: [{ workflowName: "Quality", name: "quality", status: "COMPLETED", conclusion: "SUCCESS" }] }] } });
  assert.deepEqual(await noIntegrity.run(), [{ number: 12, outcome: "required check missing" }]);
  const success = { workflowName: "Quality", name: "quality", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-12-01T00:00:00Z" };
  const rerun = wikiMergeFixture({ pulls: [numbered(f)], views: { 12: [{ statusCheckRollup: [{ workflowName: "Wiki integrity", name: "check", status: "COMPLETED", conclusion: "SUCCESS" }, success, { ...success, status: "QUEUED", conclusion: null, startedAt: null }] }] } });
  assert.deepEqual(await rerun.run(), [{ number: 12, outcome: "timed out" }]);
  for (const g of [missing, red, noIntegrity, rerun]) assert.equal(merged(g.calls).length, 0);
  const skipped = wikiMergeFixture({ pulls: [numbered(f)], views: { 12: [{ statusCheckRollup: [{ workflowName: "Wiki integrity", name: "check", status: "COMPLETED", conclusion: "SUCCESS" }, { workflowName: "Quality", name: "quality", status: "COMPLETED", conclusion: "SKIPPED" }] }] } });
  assert.deepEqual(await skipped.run(), [{ number: 12, outcome: "merged" }]);
  const done = (workflowName, name, conclusion = "SUCCESS") => ({ workflowName, name, status: "COMPLETED", conclusion });
  const jobs = wikiMergeFixture({ pulls: [numbered(f)], checks: "Quality,Commit message lint,Wiki integrity",
    views: { 12: [{ statusCheckRollup: [done("Wiki integrity", "check"), done("Quality", "quality"), done("Quality", "build", "SKIPPED"), done("Commit message lint", "commitlint")] }] } });
  assert.deepEqual(await jobs.run(), [{ number: 12, outcome: "merged" }]);
});

test("wiki merger reads the latest run of each required workflow and matches checks by their kind", async () => {
  const f = wikiMergeFixture({ pulls: [] });
  const done = (workflowName, name, conclusion = "SUCCESS") => ({ workflowName, name, status: "COMPLETED", conclusion });
  // A rerun queued before its jobs reach the rollup, and a failed latest run, both stop the merge.
  const queued = wikiMergeFixture({ pulls: [numbered(f)], headRuns: [headRun(1, "Wiki integrity"), headRun(2, "Quality"), headRun(3, "Quality", "queued", null)] });
  assert.deepEqual(await queued.run(), [{ number: 12, outcome: "timed out" }]);
  const failedRun = wikiMergeFixture({ pulls: [numbered(f)], headRuns: [headRun(1, "Wiki integrity"), headRun(2, "Quality"), headRun(3, "Quality", "completed", "failure")] });
  assert.deepEqual(await failedRun.run(), [{ number: 12, outcome: "checks failed" }]);
  const olderRerun = wikiMergeFixture({ pulls: [numbered(f)], headRuns: [headRun(1, "Wiki integrity"), headRun(2, "Quality", "queued", null), headRun(3, "Quality")] });
  assert.deepEqual(await olderRerun.run(), [{ number: 12, outcome: "timed out" }]);
  const skippedIntegrity = wikiMergeFixture({ pulls: [numbered(f)], headRuns: [headRun(1, "Wiki integrity", "completed", "skipped"), headRun(2, "Quality")] });
  assert.deepEqual(await skippedIntegrity.run(), [{ number: 12, outcome: "checks failed" }]);
  const rerunPassed = wikiMergeFixture({ pulls: [numbered(f)], headRuns: [headRun(1, "Wiki integrity"), headRun(2, "Quality", "completed", "failure"), headRun(3, "Quality")] });
  assert.deepEqual(await rerunPassed.run(), [{ number: 12, outcome: "merged" }]);
  // A check run from another app never stands in for a required workflow.
  const impostor = wikiMergeFixture({ pulls: [numbered(f)], views: { 12: [{ statusCheckRollup: [done("Wiki integrity", "check"), done("", "Quality")] }] } });
  assert.deepEqual(await impostor.run(), [{ number: 12, outcome: "required check missing" }]);
  for (const g of [queued, failedRun, olderRerun, skippedIntegrity, impostor]) assert.equal(merged(g.calls).length, 0);
  // A commit status matches its context case-insensitively.
  const status = wikiMergeFixture({ pulls: [numbered(f)], checks: "CI/Build", views: { 12: [{ statusCheckRollup: [done("Wiki integrity", "check"), { context: "ci/build", state: "SUCCESS" }] }] } });
  assert.deepEqual(await status.run(), [{ number: 12, outcome: "merged" }]);
  assert.equal(wikiMerge.runState([headRun(1, "Quality", "in_progress", null)], ["Quality"]), "pending");
  assert.equal(wikiMerge.runState([headRun(4, "Wiki integrity", "completed", "cancelled")], ["Quality"]), "failed");
});

test("wiki merger requests one rebuild per conflicting head and then hands a persistent conflict to a person", async () => {
  const f = wikiMergeFixture({ pulls: [] });
  const first = wikiMergeFixture({ pulls: [numbered(f)], views: { 12: [{ mergeable: "CONFLICTING" }] } });
  assert.deepEqual(await first.run(), [{ number: 12, outcome: "rebuild requested" }]);
  assert.deepEqual(dispatched(first.calls).map((call) => call.slice(1)), [["repos/owner/repo/actions/workflows/wiki-sync.yml/dispatches", "--method", "POST", "-H", "X-GitHub-Api-Version: 2026-03-10", "-f", "ref=main", "-f", "inputs[pr_number]=11"]]);
  const marker = { user: { id: 7 }, body: `<!-- wiki-sync-merge replay ${f.head} -->\n<!-- wiki-sync-merge run 99 -->` };
  const pending = wikiMergeFixture({ pulls: [numbered(f)], views: { 12: [{ mergeable: "CONFLICTING" }] }, comments: { 12: [marker] } });
  assert.deepEqual(await pending.run(), [{ number: 12, outcome: "rebuild pending" }]);
  const stuck = wikiMergeFixture({ pulls: [numbered(f)], views: { 12: [{ mergeable: "CONFLICTING" }] }, comments: { 12: [marker] }, runStatus: "completed" });
  const results = await stuck.run();
  assert.deepEqual(results, [{ number: 12, outcome: "needs a person" }]);
  assert.equal(wikiMerge.failed(results), true);
  const others = ["c", "d", "e"].map((c) => ({ user: { id: 7 }, body: `<!-- wiki-sync-merge replay ${c.repeat(40)} -->\n<!-- wiki-sync-merge run 98 -->` }));
  const cycling = wikiMergeFixture({ pulls: [numbered(f)], views: { 12: [{ mergeable: "CONFLICTING" }] }, comments: { 12: others } });
  assert.deepEqual(await cycling.run(), [{ number: 12, outcome: "needs a person" }]);
  assert.equal(dispatched(cycling.calls).length, 0);
  const partial = wikiMergeFixture({ pulls: [numbered(f)], views: { 12: [{ mergeable: "CONFLICTING", changedFiles: 3 }] } });
  assert.deepEqual(await partial.run(), [{ number: 12, outcome: "incomplete file list" }]);
  assert.equal(dispatched(pending.calls).length + dispatched(stuck.calls).length + dispatched(partial.calls).length, 0);
});

test("wiki merger rebuilds a conflicting maintenance PR through the workflow that wrote it", async () => {
  const f = wikiMergeFixture({ pulls: [] });
  const weekly = f.pull(20, "bot/wiki-maintenance", "docs(wiki): weekly issue and merge reconciliation", "Automated, reviewable weekly refresh of cited issue state and missed merge reconciliation. Processed 3 merged PRs: 1 changed, 2 unchanged, 0 errors.");
  const g = wikiMergeFixture({ pulls: [weekly], views: { 20: [{ mergeable: "CONFLICTING" }] } });
  assert.deepEqual(await g.run(), [{ number: 20, outcome: "rebuild requested" }]);
  assert.deepEqual(dispatched(g.calls).map((call) => call.slice(1)), [["repos/owner/repo/actions/workflows/wiki-issue-sync.yml/dispatches", "--method", "POST", "-H", "X-GitHub-Api-Version: 2026-03-10", "-f", "ref=main"]]);
  assert.equal(wikiMerge.wikiSource({ ...weekly, body: weekly.body.replace("Processed 3", "Processed 4") }), undefined);
});

test("hourly merge slots are stable per origin across remote formats", () => {
  const { mergeSchedule } = require("./init-repository.cjs");
  const bytes = fs.readFileSync(path.join(SKILL, "assets/repository/.github/workflows/wiki-sync-merge.yml"));
  const https = mergeSchedule(bytes, "https://github.com/Owner/repo.git");
  assert.deepEqual(https, mergeSchedule(bytes, "git@github.com:owner/repo.git"));
  assert.notDeepEqual(https, mergeSchedule(bytes, "https://github.com/owner/other"));
  assert.deepEqual(bytes, mergeSchedule(bytes, null));
});

test("empty wiki sweeps skip bot identity", async () => {
  const f = wikiMergeFixture({ pulls: [] });
  assert.deepEqual(await f.run(), []);
  assert.equal(f.calls.some(args => args[1] === "user"), false);
});

test("merge errors require read-back and never cause a second merge attempt", async () => {
  const pull = numbered(wikiMergeFixture({ pulls: [] }));
  for (const [after, message, outcome] of [
    [{ state: "MERGED" }, "lost response", "merged"],
    [{ baseRefOid: "f".repeat(40) }, "Base branch was modified.", "moved before merge"],
    [{}, "Base branch was modified.", "error"],
    [{ state: "MERGED", headRefOid: "e".repeat(40) }, "lost response", "error"],
    [{}, "permission denied", "error"],
  ]) {
    const f = wikiMergeFixture({ pulls: [pull], views: { 12: [{}, {}, {}, after] } });
    const result = await f.run({ gh: (...args) => {
      const value = f.gh(...args);
      if (args[1] === "merge") throw new Error(message);
      return value;
    } });
    assert.equal(result[0].outcome, outcome);
    assert.equal(merged(f.calls).length, 1);
  }
});
require("./wiki/lib/merge-reads.test.cjs");
