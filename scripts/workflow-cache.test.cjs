"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { mergeSchedule } = require("./init-repository.cjs");

const SKILL = path.resolve(__dirname, "..");
const ORIGIN = "https://github.com/example/npm-target.git";
const WORKFLOWS = ["wiki-check.yml", "wiki-sync.yml", "wiki-issue-sync.yml", "wiki-sync-merge.yml"];
const OPT_OUT = /^ {10}package-manager-cache: false\n/gm;

function workflowFile(root, name) { return path.join(root, ".github/workflows", name); }

// Reads the `with` inputs of every setup-node step as the runner passes them: strings.
function setupNodeInputs(workflow) {
  return workflow.split(/^ {6}- /m).slice(1).filter((step) => /^ {8}uses: actions\/setup-node@/m.test(step)).map((step) => {
    const block = step.match(/^ {8}with:\n((?: {10}.*\n)+)/m);
    const entries = (block ? block[1] : "").split("\n").map((line) => line.match(/^ {10}([\w-]+): (.*)$/)).filter(Boolean);
    return Object.fromEntries(entries.map(([, key, value]) => [key, value.replace(/^"(.*)"$/, "$1")]));
  });
}

// Follows the cache decision in setup-node v7.2.0 src/main.ts and src/cache-restore.ts.
// Returns the failure setup-node would report, or null when the step continues.
function setupNodeCacheFailure(root, inputs) {
  let manager = inputs.cache || "";
  if (!manager && (inputs["package-manager-cache"] || "true").toUpperCase() === "TRUE") {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    const engines = [manifest.devEngines?.packageManager || []].flat().map((engine) => engine.name);
    if ([...engines, manifest.packageManager].some((name) => /^(\^)?npm(@.*)?$/.test(name || ""))) manager = "npm";
  }
  if (!manager) return null;
  const lockfiles = ["package-lock.json", "npm-shrinkwrap.json", "yarn.lock"];
  return lockfiles.some((name) => fs.existsSync(path.join(root, name))) ? null : "Dependencies lock file is not found";
}

function installNpmTarget(t, manifest) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-npm-target-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["remote", "add", "origin", ORIGIN], { cwd: root });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "npm-target", private: true, ...manifest }));
  execFileSync(process.execPath, [path.join(SKILL, "scripts/init-repository.cjs"), "--repo", root], { cwd: root, stdio: "pipe" });
  return root;
}

for (const [label, manifest] of [
  ["packageManager", { packageManager: "npm@11.6.2" }],
  ["devEngines", { devEngines: { packageManager: { name: "npm" } } }],
]) {
  test(`installed workflows start in an npm ${label} target without a lockfile`, (t) => {
    const root = installNpmTarget(t, manifest);
    for (const name of ["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "node_modules"]) assert.equal(fs.existsSync(path.join(root, name)), false, name);
    for (const name of WORKFLOWS) {
      const installed = fs.readFileSync(workflowFile(root, name), "utf8");
      const steps = setupNodeInputs(installed);
      assert.equal(steps.length, 1, name);
      assert.equal(steps[0]["package-manager-cache"], "false", name);
      assert.equal(setupNodeCacheFailure(root, steps[0]), null, name);

      const unsafe = installed.replace(OPT_OUT, "");
      assert.notEqual(unsafe, installed, name);
      assert.match(setupNodeCacheFailure(root, setupNodeInputs(unsafe)[0]), /lock file is not found/, name);
    }
  });
}

test("the cache check blames only npm targets that lack a lockfile", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-cache-control-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const declare = (packageManager) => fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ packageManager }));
  declare("pnpm@10.34.10");
  assert.equal(setupNodeCacheFailure(root, {}), null);
  declare("npm@11.6.2");
  assert.match(setupNodeCacheFailure(root, {}), /lock file is not found/);
  assert.match(setupNodeCacheFailure(root, { cache: "npm", "package-manager-cache": "false" }), /lock file is not found/);
  fs.writeFileSync(path.join(root, "package-lock.json"), "{}");
  assert.equal(setupNodeCacheFailure(root, {}), null);
});

test("installed workflows and repository mirrors match the shipped templates", (t) => {
  const root = installNpmTarget(t, { packageManager: "npm@11.6.2" });
  for (const name of WORKFLOWS) {
    const template = fs.readFileSync(workflowFile(path.join(SKILL, "assets/repository"), name));
    assert.deepEqual(fs.readFileSync(workflowFile(SKILL, name)), template, name);
    const expected = name === "wiki-sync-merge.yml" ? mergeSchedule(template, ORIGIN) : template;
    assert.deepEqual(fs.readFileSync(workflowFile(root, name)), expected, name);
  }
});
