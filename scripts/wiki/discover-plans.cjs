#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { repoRoot, atomicWrite } = require("./lib/common.cjs");
const { discover } = require("./lib/plans.cjs");

const MAX_REPORTED_GAPS = 20;

function parse(argv) {
  const out = { repo: process.cwd(), plansDirs: [], json: "", sinceDays: 0 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--repo") out.repo = argv[++i];
    else if (argv[i] === "--plans-dir") out.plansDirs.push(argv[++i]);
    else if (argv[i] === "--json") out.json = argv[++i];
    else if (argv[i] === "--since-days") out.sinceDays = Number(argv[++i]);
    else if (argv[i] === "--help") out.help = true;
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return out;
}

/** Plain-text summary of what could not be evaluated. It names stores, record lines and reasons, never contents or full paths. */
function describeGaps({ gaps }) {
  const lines = gaps.slice(0, MAX_REPORTED_GAPS).map((gap) => {
    const more = gap.count > gap.lines.length ? ", ..." : "";
    const where = gap.lines.length ? ` line ${gap.lines.join(", ")}${more}` : "";
    return `  ${gap.store}: ${gap.source}${where}: ${gap.reason} (${gap.detail})`;
  });
  if (gaps.length > lines.length) lines.push(`  ${gaps.length - lines.length} more in coverage.gaps`);
  return lines.join("\n");
}

function main() {
  let args;
  try { args = parse(process.argv.slice(2)); } catch (error) { console.error(`FAIL ${error.message}`); return 2; }
  if (args.help) {
    console.log("Usage: discover-plans.cjs [--repo <path>] [--plans-dir <path> ...] [--since-days <n>] [--json <manifest.json>]\nExit status: 0 complete, 1 partial (some records could not be evaluated), 2 failed");
    return 0;
  }
  if (!Number.isFinite(args.sinceDays) || args.sinceDays < 0) {
    console.error("FAIL --since-days must be a non-negative number");
    return 2;
  }
  const root = repoRoot(args.repo);
  const manifest = discover(root, args.plansDirs, { sinceDays: args.sinceDays });
  if (args.json) {
    const output = path.resolve(args.json);
    atomicWrite(output, JSON.stringify(manifest, null, 2) + "\n", { mode: 0o600 });
    fs.chmodSync(output, 0o600);
    console.log(`${manifest.coverage.complete ? "PASS" : "PARTIAL"} wrote ${manifest.summary.total} candidates to ${output}`);
  } else {
    console.log(JSON.stringify({ repository: manifest.repository.root, summary: manifest.summary, coverage: manifest.coverage, candidates: manifest.candidates.map(({ body: _body, ...item }) => item) }, null, 2));
  }
  if (manifest.summary.ambiguous) console.warn(`warning: ${manifest.summary.ambiguous} candidates require repository-association review`);
  if (manifest.coverage.complete) return 0;
  console.error(`INCOMPLETE plan discovery could not evaluate every record; a plan may be missing\n${describeGaps(manifest.coverage)}`);
  return 1;
}

if (require.main === module) {
  // Status 1 means partial coverage, so an unexpected failure needs its own status. Let piped output drain before exiting.
  try { process.exitCode = main(); } catch (error) {
    console.error(`FAIL plan discovery failed: ${error.message}`);
    process.exitCode = 2;
  }
}
module.exports = { parse, describeGaps, main };
