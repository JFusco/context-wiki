"use strict";

// Merges green canonical wiki PRs (bot/wiki-sync/<n> and bot/wiki-maintenance) and asks the
// workflow that wrote a conflicting one to rebuild it, once per head. It never commits or pushes:
// the wiki workflows stay the only writers of bot/wiki-* branches. Run by wiki-sync-merge.yml.

const { mergeGh } = require("./lib/merge-reads.cjs");
const { setTimeout: delay } = require("node:timers/promises");

const ACTIONS_BOT = { login: "github-actions[bot]", id: 41898282 };
const SKIP_RELEASE = " [skip release]";
const COUNTS = "Processed (\\d+) merged PRs: (\\d+) changed, (\\d+) unchanged, 0 errors\\.";
const MAINTENANCE = [
  { title: "docs(wiki): reconcile missed merges", body: new RegExp(`^Automated, reviewable batch wiki reconciliation\\. ${COUNTS}$`), workflow: "wiki-sync.yml" },
  { title: "docs(wiki): weekly issue and merge reconciliation", body: new RegExp(`^Automated, reviewable weekly refresh of cited issue state and missed merge reconciliation\\. ${COUNTS}$`), workflow: "wiki-issue-sync.yml" },
];
const VIEW_FIELDS = "state,isDraft,isCrossRepository,headRefName,headRefOid,baseRefName,baseRefOid,mergeable,title,body,changedFiles,statusCheckRollup";
const SCAN_WAIT_BUDGET = 10 * 60_000;
const UNKNOWN_READS = 6;
const PASSING = new Set(["SUCCESS", "SKIPPED", "NEUTRAL"]);
// A person must look at these, so the job fails after the scan; the other PRs are still handled.
const FAILING = new Set(["error", "rebuild unconfirmed", "needs a person", "required check missing"]);

const MAX_REBUILDS = 3;
const replayMarker = (head) => `<!-- wiki-sync-merge replay ${head} -->`;
const replayRunMarker = /(?:^|\n)<!-- wiki-sync-merge run ([1-9]\d*) -->(?:\n|$)/;
const isId = (id) => Number.isSafeInteger(id) && id > 0;
const oneLine = (text) => String(text).replace(/[\r\n]+/g, " ");
const titled = (title, canonical) => title === canonical || title === canonical + SKIP_RELEASE;
const failed = (results) => results.some((result) => FAILING.has(result.outcome));

const defaultGh = mergeGh();

/** The workflow that writes this PR and its rebuild inputs, or undefined when it is not a canonical wiki PR. */
function wikiSource(pull) {
  const ref = pull?.head?.ref;
  const source = typeof ref === "string" ? /^bot\/wiki-sync\/([1-9]\d*)$/.exec(ref)?.[1] : undefined;
  if (source) {
    if (!titled(pull.title, `docs(wiki): reconcile PR #${source}`) || pull.body !== `Automated, reviewable wiki reconciliation for merged PR #${source}.`) return undefined;
    return { workflow: "wiki-sync.yml", inputs: { pr_number: source }, label: `merged PR #${source}`, parent: Number(source) };
  }
  if (ref !== "bot/wiki-maintenance") return undefined;
  const kind = MAINTENANCE.find((entry) => titled(pull.title, entry.title));
  const counts = kind && typeof pull.body === "string" ? kind.body.exec(pull.body) : null;
  if (!counts || BigInt(counts[1]) !== BigInt(counts[2]) + BigInt(counts[3])) return undefined;
  return { workflow: kind.workflow, inputs: {}, label: "wiki maintenance" };
}

/** List-response identity: written by the BOT_TOKEN account, same repository, default branch, canonical title and body. */
function hasWikiIdentity(pull, { repository, base, botId }) {
  return pull?.state === "open" && pull.draft === false && pull.user?.id === botId && pull.head?.repo?.full_name === repository &&
    pull.base?.ref === base && !!wikiSource(pull);
}

const safePath = (file) => typeof file === "string" && !file.split("/").some((part) => ["", ".", ".."].includes(part));
const wikiPath = (file) => safePath(file) && file.startsWith("wiki/") && file.endsWith(".md") && file !== "wiki/connections.md";

/** Only authored wiki Markdown, renames included. */
function wikiFiles(files) {
  return files.length > 0 && files.every((file) => wikiPath(file.filename) && (!file.previous_filename || wikiPath(file.previous_filename)));
}

/** Every commit on the head is authored and committed by the Actions bot, and the list ends at the head. */
function actionsCommits(commits, head) {
  const bot = (user) => user?.login === ACTIONS_BOT.login && user?.id === ACTIONS_BOT.id;
  return commits.length > 0 && commits.at(-1)?.sha === head && commits.every((commit) => bot(commit.author) && bot(commit.committer));
}

/** A `gh pr view` read of the same pull request that still matches what qualified. */
function samePR(view, pull, base) {
  return view.state === "OPEN" && view.isDraft === false && view.isCrossRepository === false && view.headRefName === pull.head.ref &&
    view.baseRefName === base && view.headRefOid === pull.head.sha && view.title === pull.title && view.body === pull.body;
}

/** The checks a wiki PR must pass, by GitHub Actions workflow name (or commit status context), from WIKI_REQUIRED_CHECKS. */
const requiredChecks = (list) => [...new Set(String(list || "").split(",").map((name) => name.trim()).filter(Boolean))];

/**
 * passed, pending or failed, from the PR's check rollup: Wiki integrity succeeds, each required name has finished
 * passing jobs of that Actions workflow or a passing commit status of that context, and every other check finished cleanly.
 */
// A commit status is matched by its context, case-insensitively as GitHub does; a check run only by its Actions workflow.
const rollupEntry = (entry) => entry.context
  ? { kind: "status", workflowName: "", name: entry.context, status: ["PENDING", "EXPECTED"].includes(entry.state) ? "IN_PROGRESS" : "COMPLETED", conclusion: entry.state, startedAt: entry.startedAt }
  : { ...entry, kind: "check" };
const named = (check, name) => check.kind === "check" ? check.workflowName === name : check.name.toLowerCase() === name.toLowerCase();

function checkState(rollup, required) {
  const latest = new Map();
  for (const check of rollup.map(rollupEntry)) {
    const key = JSON.stringify([check.kind, check.workflowName || "", check.kind === "status" ? check.name.toLowerCase() : check.name]), prior = latest.get(key);
    // An unfinished run of a check (a queued rerun has no start time yet) outranks every finished one.
    if (!prior || (prior.status === "COMPLETED" && (check.status !== "COMPLETED" || (check.startedAt || "") >= (prior.startedAt || "")))) latest.set(key, check);
  }
  const checks = [...latest.values()];
  const finished = (check) => check.status === "COMPLETED";
  if (checks.some((check) => finished(check) && !PASSING.has(check.conclusion))) return "failed";
  const integrity = checks.filter((check) => check.kind === "check" && check.workflowName === "Wiki integrity" && check.name === "check");
  const groups = required.map((name) => checks.filter((check) => named(check, name)));
  const settled = (group, passing) => group.length > 0 && group.every((check) => finished(check) && passing(check.conclusion));
  // A skipped or neutral job counts as passing, as GitHub counts it; Wiki integrity itself must succeed.
  const present = settled(integrity, (conclusion) => conclusion === "SUCCESS") && groups.every((group) => settled(group, (conclusion) => PASSING.has(conclusion)));
  return present && checks.every(finished) ? "passed" : "pending";
}

/** The required names, Wiki integrity included, with no job or commit status at all on the head. */
const absentChecks = (rollup, required) => {
  const checks = rollup.map(rollupEntry);
  return ["Wiki integrity", ...required.filter((name) => name !== "Wiki integrity")].filter((name) => !checks.some((check) => named(check, name)));
};

/**
 * passed, pending or failed, from the Actions runs on the head. Any unfinished run of a required workflow, or of Wiki
 * integrity, waits, a rerun of an older run or one queued before its jobs reach the rollup included. Otherwise the most
 * recently started run decides: a passing conclusion, and success for Wiki integrity.
 */
function runState(runs, required) {
  let state = "passed";
  for (const name of new Set([...required, "Wiki integrity"])) {
    const own = runs.filter((run) => run.name === name);
    if (!own.length) continue;
    if (own.some((run) => run.status !== "completed")) {
      state = "pending";
      continue;
    }
    const latest = own.sort((left, right) => String(right.run_started_at || "").localeCompare(String(left.run_started_at || "")) || right.id - left.id)[0];
    const conclusion = String(latest.conclusion).toUpperCase();
    if (name === "Wiki integrity" ? conclusion !== "SUCCESS" : !PASSING.has(conclusion)) return "failed";
  }
  return state;
}

async function mergeWikiSync({ repository = process.env.GITHUB_REPOSITORY, checks: requiredList = process.env.WIKI_REQUIRED_CHECKS, gh = defaultGh, wait = delay, now = () => performance.now(), log = console.log } = {}) {
  if (!/^[^/\s]+\/[^/\s]+$/.test(repository || "")) throw new Error("GITHUB_REPOSITORY must be an owner/repository slug.");
  const required = requiredChecks(requiredList);
  // A PR could merge before its other checks report, so nothing merges until the workflow names them.
  if (!required.length) {
    log("::warning::WIKI_REQUIRED_CHECKS names no checks; list this repository's PR check workflows in wiki-sync-merge.yml. No wiki PR was merged.");
    return [];
  }
  const json = (...args) => JSON.parse(gh(...args));
  const pages = (endpoint) => json("api", "--paginate", "--slurp", endpoint).flat();
  const base = gh("api", `repos/${repository}`, "--jq", ".default_branch");
  if (!base) throw new Error("The repository default branch is unavailable.");
  const pulls = pages(`repos/${repository}/pulls?state=open&base=${encodeURIComponent(base)}&per_page=100`)
    .filter((pull) => typeof pull?.head?.ref === "string" && pull.head.ref.startsWith("bot/wiki-"))
    .sort((left, right) => left.number - right.number);
  if (!pulls.length) return [];
  const bot = json("api", "user");
  if (!isId(bot?.id)) throw new Error("The BOT_TOKEN account is unavailable.");
  const read = (number) => json("pr", "view", number, "--repo", repository, "--json", VIEW_FIELDS);
  const baseTip = () => gh("api", `repos/${repository}/git/ref/heads/${base}`, "--jq", ".object.sha");
  // Both reads must pass: the rollup carries each job and commit status, the runs carry a queued rerun with no job yet.
  const greenState = (view, head) => {
    const rollup = checkState(view.statusCheckRollup || [], required);
    if (rollup !== "passed") return rollup;
    const page = json("api", `repos/${repository}/actions/runs?head_sha=${head}&per_page=100`);
    const runs = page?.workflow_runs || [];
    return runs.length < (page?.total_count ?? 0) ? "pending" : runState(runs, required);
  };
  const pollDeadline = now() + SCAN_WAIT_BUDGET;
  const context = { repository, base, botId: bot.id };

  async function waitForPoll(milliseconds) {
    if (now() + milliseconds >= pollDeadline) return false;
    await wait(milliseconds);
    return now() < pollDeadline;
  }

  function replay(number, pull) {
    const head = pull.head.sha, source = wikiSource(pull), marker = replayMarker(head);
    const commentsEndpoint = `repos/${repository}/issues/${number}/comments`;
    const requests = pages(`${commentsEndpoint}?per_page=100`).filter((comment) => comment.user?.id === bot.id && /<!-- wiki-sync-merge replay [0-9a-f]{40} -->/.test(comment.body || ""));
    const recorded = requests.find((comment) => comment.body.includes(marker));
    if (recorded) {
      const runId = replayRunMarker.exec(recorded.body)?.[1];
      if (!runId) {
        log(`::warning::PR #${number}: rebuild run ID is unavailable for ${head}. Check the dispatch, then delete the rebuild comment to request another.`);
        return "rebuild unconfirmed";
      }
      if (gh("api", `repos/${repository}/actions/runs/${runId}`, "--jq", ".status") !== "completed") return "rebuild pending";
      const current = read(number);
      if (!samePR(current, pull, base) || current.mergeable !== "CONFLICTING") return "conflict not confirmed after rebuild";
      log(`::warning::PR #${number} still conflicts at ${head} after rebuild run ${runId} completed. A person must resolve it.`);
      return "needs a person";
    }
    // Each rebuild starts from the current base, so a rebuilt head that conflicts again means the base moved; a few is enough.
    if (requests.length >= MAX_REBUILDS) {
      log(`::warning::PR #${number} still conflicts at ${head} after ${requests.length} rebuilds. A person must resolve it.`);
      return "needs a person";
    }
    const body = `This PR conflicts with \`${base}\` at ${head}. Requesting a rebuild of ${source.label} through \`${source.workflow}\`.\n\n${marker}`;
    // Record first, so a failed dispatch is never repeated for the same head.
    const comment = json("api", commentsEndpoint, "--method", "POST", "-f", `body=${body}`);
    if (!isId(comment?.id)) throw new Error("GitHub did not return a replay comment ID.");
    try {
      const inputs = Object.entries(source.inputs).flatMap(([key, value]) => ["-f", `inputs[${key}]=${value}`]);
      const receipt = gh("api", `repos/${repository}/actions/workflows/${source.workflow}/dispatches`, "--method", "POST",
        "-H", "X-GitHub-Api-Version: 2026-03-10", "-f", `ref=${base}`, ...inputs);
      const runId = Number(JSON.parse(receipt || "null")?.workflow_run_id);
      if (!isId(runId)) throw new Error("GitHub did not return a workflow run ID.");
      gh("api", `repos/${repository}/issues/comments/${comment.id}`, "--method", "PATCH", "-f", `body=${body}\n<!-- wiki-sync-merge run ${runId} -->`);
    } catch (error) {
      log(`::warning::PR #${number}: could not record the rebuild run for ${head}. ${oneLine(error.message)} Check the dispatch, then delete the rebuild comment to request another.`);
      return "rebuild unconfirmed";
    }
    return "rebuild requested";
  }

  async function settle(pull) {
    const number = String(pull.number);
    if (!hasWikiIdentity(pull, context)) return "not canonical";
    const initial = read(number);
    if (!samePR(initial, pull, base)) return "changed since listed";
    const files = pages(`repos/${repository}/pulls/${number}/files?per_page=100`);
    if (!wikiFiles(files)) return "not canonical";
    if (!actionsCommits(pages(`repos/${repository}/pulls/${number}/commits?per_page=100`), pull.head.sha)) return "not canonical";
    const parent = wikiSource(pull).parent;
    if (parent) {
      const source = json("api", `repos/${repository}/pulls/${parent}`);
      if (!source.merged_at || source.base?.ref !== base || typeof source.head?.ref !== "string" || source.head.ref.startsWith("bot/wiki-")) return "not canonical";
    }
    const fileCount = new Set(files.map((file) => file.filename)).size;
    const baseOid = initial.baseRefOid, tip = baseTip();

    function replayConflict(conflict, currentTip) {
      if (conflict.baseRefOid !== baseOid || currentTip !== tip) {
        const current = read(number);
        if (!samePR(current, pull, base) || current.baseRefOid !== conflict.baseRefOid || baseTip() !== currentTip) return "moved before replay";
        if (current.mergeable !== "CONFLICTING") return "not ready for replay";
      }
      return replay(number, pull);
    }

    let unknown = 0;
    for (;;) {
      const view = read(number);
      if (!samePR(view, pull, base)) return "changed since listed";
      if (view.changedFiles !== fileCount) return "incomplete file list";
      if (view.mergeable === "CONFLICTING") return replayConflict(view, baseTip());
      if (view.baseRefOid !== baseOid) return "moved before merge";
      if (view.mergeable !== "MERGEABLE") {
        // Per PR, outside the shared budget: mergeability is recomputed for every PR after each merge.
        if (++unknown >= UNKNOWN_READS) return "mergeability unknown";
        await wait(5_000);
        continue;
      }
      const checks = greenState(view, pull.head.sha);
      if (checks === "failed") return "checks failed";
      if (checks === "pending") {
        if (!(await waitForPoll(10_000))) {
          const absent = absentChecks(view.statusCheckRollup || [], required);
          if (!absent.length) return "timed out";
          log(`::warning::PR #${number}: ${absent.join(", ")} never reported on ${pull.head.sha}. Check WIKI_REQUIRED_CHECKS in wiki-sync-merge.yml.`);
          return "required check missing";
        }
        continue;
      }
      const current = read(number), currentTip = baseTip();
      if (!samePR(current, pull, base)) return "moved before merge";
      if (current.changedFiles !== fileCount) return "incomplete file list";
      if (current.mergeable === "CONFLICTING") return replayConflict(current, currentTip);
      if (current.baseRefOid !== baseOid || currentTip !== tip) return "moved before merge";
      if (current.mergeable !== "MERGEABLE" || greenState(current, pull.head.sha) !== "passed") return "not ready at merge";
      try {
        gh("pr", "merge", number, "--repo", repository, "--merge", "--match-head-commit", pull.head.sha);
      } catch (error) {
        // A lost response can follow a completed merge. Never resend here.
        const after = read(number);
        if (after.state === "MERGED" && after.headRefOid === pull.head.sha && after.baseRefName === base) return "merged";
        if (/Base branch was modified/i.test(String(error.stderr || error.message)) &&
            samePR(after, pull, base) && (after.baseRefOid !== baseOid || baseTip() !== tip)) {
          return "moved before merge";
        }
        throw error;
      }
      return "merged";
    }
  }

  const results = [];
  for (const pull of pulls) {
    let outcome;
    try {
      outcome = await settle(pull);
    } catch (error) {
      outcome = "error";
      log(`::error::PR #${pull.number}: ${oneLine(error.message)}`);
    }
    log(`PR #${pull.number}: ${outcome}`);
    results.push({ number: pull.number, outcome });
  }
  return results;
}

if (require.main === module) {
  mergeWikiSync().then((results) => {
    if (failed(results)) process.exitCode = 1;
  }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { mergeWikiSync, failed, wikiSource, hasWikiIdentity, wikiFiles, actionsCommits, checkState, runState, requiredChecks };
