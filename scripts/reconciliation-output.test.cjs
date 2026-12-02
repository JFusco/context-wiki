"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { text } = require("node:stream/consumers");
const test = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");

const cli = path.resolve(__dirname, "../assets/repository/scripts/wiki/reconcile-merges.cjs");
const fixture = path.resolve(__dirname, "fixtures/reconciliation-batch.cjs");
const count = 8192;

function startBatch(t, partial) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-output-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const repository = partial ? "example/partial" : "example/success";
  const child = spawn(process.execPath, [
    "--require", fixture, cli, "--repository", repository, "--since", "2026-10-01",
  ], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  return { stdout: child.stdout, stderr: text(child.stderr), closed: once(child, "close") };
}

for (const partial of [false, true]) {
  const outcome = partial ? "partial failure" : "success";

  test(`piped batch summary is complete on ${outcome}`, async (t) => {
    const { stdout, stderr, closed } = startBatch(t, partial);
    await once(stdout, "readable");
    await delay(50); // Leave the writer backpressured before draining its output.
    const summary = JSON.parse(await text(stdout));
    assert.deepEqual(await closed, [partial ? 2 : 0, null]);
    assert.equal((await stderr).trim(), partial ? "FAIL merge reconciliation failed for 1 pull request(s)" : "");
    assert.equal(summary.processed, count);
    assert.equal(summary.changed, 0);
    assert.equal(summary.unchanged, count - Number(partial));
    assert.equal(summary.errors, Number(partial));
    assert.equal(summary.results.length, count);
    const last = summary.results.at(-1);
    assert.equal(last.number, count);
    assert.equal(last.status, partial ? "error" : "unchanged");
    if (partial) assert.equal(last.error, "fixture files unavailable");
  });

  test(`early reader closure preserves the exit code on ${outcome}`, async (t) => {
    const { stdout, closed, stderr } = startBatch(t, partial);
    await once(stdout, "readable");
    stdout.destroy();
    assert.deepEqual(await closed, [partial ? 2 : 0, null]);
    assert.doesNotMatch(await stderr, /EPIPE/);
  });
}
