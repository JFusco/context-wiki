"use strict";

const { execFileSync } = require("node:child_process");

// Restrict the repository token and retries to the merger's known read shapes.
// User identity, PR rollups, dispatch, comments and merges keep the bot identity.
function repositoryRead(args) {
  if (args[0] !== "api") return false;
  if (args.length === 4 && args[1] === "--paginate" && args[2] === "--slurp") return args[3].startsWith("repos/");
  return args[1]?.startsWith("repos/") && (args.length === 2 || (args.length === 4 && args[2] === "--jq"));
}

function invoke(args, env) {
  return execFileSync("gh", args, { env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120_000 }).trim();
}

function mergeGh({ execute = invoke, env = process.env, random = Math.random,
  pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } = {}) {
  return (...args) => {
    const read = repositoryRead(args);
    const { WIKI_READ_TOKEN, ...child } = env;
    if (read && WIKI_READ_TOKEN) child.GH_TOKEN = WIKI_READ_TOKEN;
    for (let attempt = 0; ; attempt++) {
      try {
        return execute(args, child);
      } catch (error) {
        if (!read || attempt >= 2) throw error;
        const detail = String(error.stderr || error.message);
        // Never probe an exhausted quota. Fail visibly and let the next scheduled
        // sweep re-evaluate it. Permission failures must remain visible too.
        if (!/\bHTTP (502|503|504)\b/i.test(detail) || /rate limit|retry-after/i.test(detail)) throw error;
        pause(1000 * 2 ** attempt + Math.floor(1000 * random()));
      }
    }
  };
}

module.exports = { mergeGh };
