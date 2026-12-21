"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { mergeGh } = require("./merge-reads.cjs");
const env = { GH_TOKEN: "bot", WIKI_READ_TOKEN: "repository" };

test("sweeps use the repository token and recover after two temporary failures", () => {
  const pauses = [];
  const gh = mergeGh({ env, random: () => 0.5, pause: ms => pauses.push(ms), execute(args, child) {
    assert.equal(child.GH_TOKEN, "repository");
    assert.equal(child.WIKI_READ_TOKEN, undefined);
    if (pauses.length < 2) throw new Error("gh: HTTP 503");
    return "ok";
  } });
  assert.equal(gh("api", "--paginate", "--slurp", "repos/org/project/pulls"), "ok");
  assert.deepEqual(pauses, [1500, 2500]);
});

test("writes, identity and quota failures are never retried, and bad gateways stop after three reads", () => {
  for (const [args, message, token, count] of [
    [["api", "user"], "HTTP 503", "bot", 1],
    [["api", "repos/a/b/dispatches", "--method", "POST"], "HTTP 503", "bot", 1],
    [["api", "repos/a/b/comments/1", "--method", "PATCH"], "HTTP 503", "bot", 1],
    [["pr", "merge", "1"], "HTTP 503", "bot", 1],
    [["api", "repos/a/b"], "HTTP 403", "repository", 1],
    [["api", "repos/a/b"], "HTTP 429", "repository", 1],
    [["api", "repos/a/b"], "HTTP 503 Retry-After: 30", "repository", 1],
    [["api", "repos/a/b", "--jq", ".default_branch"], "HTTP 502", "repository", 3],
  ]) {
    let calls = 0;
    const gh = mergeGh({ env, pause() {}, execute(_args, child) {
      calls++;
      assert.equal(child.GH_TOKEN, token);
      throw new Error(message);
    } });
    assert.throws(() => gh(...args), error => error.message === message);
    assert.equal(calls, count);
  }
});
