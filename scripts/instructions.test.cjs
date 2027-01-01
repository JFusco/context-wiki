"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { lstatSync, readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const root = resolve(__dirname, "..");
const scopes = ["assets"];

function visible(text) {
  return text.replace(/<!--[\s\S]*?-->/g, " ").replace(/^\s*```[^\n]*\n[\s\S]*?^\s*```\s*$/gm, " ");
}

const expected = ["", ...scopes.map(scope => scope + "/")].flatMap(prefix =>
  [prefix + "AGENTS.md", prefix + "CLAUDE.md"]).sort();

function checkPairs(files) {
  assert.deepEqual([...files.keys()].sort(), expected);
  const guide = visible(files.get("AGENTS.md"));
  for (const file of expected) {
    const content = files.get(file);
    if (file.endsWith("CLAUDE.md")) {
      const first = content.replace(/<!--[\s\S]*?-->/g, " ").trim().split(/\r?\n/)[0];
      assert.equal(first.trim(), "@AGENTS.md", file);
    } else {
      assert.ok(visible(content).trim(), file);
      if (file !== "AGENTS.md") {
        const links = [...guide.matchAll(/^(?:- )?\[[^\]\n]+\]\(([^)\n]+)\)/gm)];
        assert.ok(links.some(match => match[1] === file), "Missing root link to " + file);
      }
    }
  }
}

test("the reviewed instruction scopes have real files, root routes and sibling imports", () => {
  const paths = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard",
    "AGENTS.md", "CLAUDE.md", "AGENTS.override.md", "*/AGENTS.md", "*/CLAUDE.md", "*/AGENTS.override.md"],
  { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
  assert.deepEqual(paths.sort(), expected);
  const files = new Map();
  for (const file of paths) {
    const path = resolve(root, file);
    assert.ok(lstatSync(path).isFile(), file);
    files.set(file, readFileSync(path, "utf8"));
  }
  assert.equal(files.get("CLAUDE.md"), "@AGENTS.md\n");
  checkPairs(files);
});

test("missing pairs, hidden routes, shadow overrides and broken imports fail", () => {
  const files = new Map([["AGENTS.md", scopes.map(s => "[" + s + "](" + s + "/AGENTS.md)").join("\n")],
    ["CLAUDE.md", "<!-- managed -->\n@AGENTS.md\n"]]);
  for (const scope of scopes) {
    files.set(scope + "/AGENTS.md", "Local rules");
    files.set(scope + "/CLAUDE.md", "@AGENTS.md\n");
  }
  checkPairs(files);
  const prefix = scopes[0] + "/";
  const missing = new Map(files);
  missing.delete(prefix + "AGENTS.md");
  missing.delete(prefix + "CLAUDE.md");
  assert.throws(() => checkPairs(missing));
  assert.throws(() => checkPairs(new Map(files).set("AGENTS.md", "Root rules\n<!--\n" + files.get("AGENTS.md") + "\n-->")), /Missing root link/);
  assert.throws(() => checkPairs(new Map(files).set(prefix + "AGENTS.override.md", "override")));
  for (const text of ["<!-- @AGENTS.md -->", "```\n@AGENTS.md\n```", "@../AGENTS.md", "@AG<!-- -->ENTS.md"]) {
    assert.throws(() => checkPairs(new Map(files).set(prefix + "CLAUDE.md", text)));
  }
});
