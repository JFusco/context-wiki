#!/usr/bin/env node
"use strict";

const { repoRoot } = require("./lib/common.cjs");
const { discover } = require("./lib/plans.cjs");

function main() {
  const root = repoRoot(process.cwd());
  // Sync context wiki journals every substantive merged PR; only an executed plan still needs same-delivery wiki work.
  try {
    const manifest = discover(root, [], { sinceDays: 2 });
    const pending = manifest.candidates.filter((item) => item.association !== "unmatched");
    if (pending.length) console.warn(`wiki warning: ${pending.length} historical plan candidates still need an evidence audit`);
    if (!manifest.coverage.complete) console.warn("wiki warning: plan discovery is incomplete; run node scripts/wiki/discover-plans.cjs for the skipped records");
  } catch (error) { console.warn(`wiki warning: plan discovery failed open: ${error.message}`); }
  return 0;
}
if (require.main === module) process.exit(main());
module.exports = { main };
