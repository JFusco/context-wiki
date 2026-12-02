"use strict";

// Feed the CLI a large batch without launching gh or changing wiki files.
const childProcess = require("node:child_process");
const { execFileSync } = childProcess;
const count = 8192;

childProcess.execFileSync = function (command, args, options) {
  if (command !== "gh") return execFileSync(command, args, options);
  const endpoint = args[1];
  const repository = endpoint.split("/").slice(1, 3).join("/");
  if (endpoint.includes("/pulls?")) {
    const pulls = Array.from({ length: count }, (_, index) => ({
      number: index + 1,
      merged_at: "2026-11-01T00:00:00Z",
      html_url: `https://github.com/${repository}/pull/${index + 1}`,
    }));
    return JSON.stringify([pulls]);
  }
  if (repository === "example/partial" && endpoint.includes(`/pulls/${count}/files?`)) {
    throw new Error("fixture files unavailable");
  }
  if (/\/(files|commits)\?/.test(endpoint)) return "[[]]";
  throw new Error(`Unexpected fixture endpoint ${endpoint}`);
};
