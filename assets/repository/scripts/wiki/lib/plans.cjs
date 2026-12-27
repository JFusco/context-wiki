"use strict";

const { constants: { MAX_STRING_LENGTH }, isUtf8 } = require("node:buffer");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { digest, git, remoteSlug, walk, slash } = require("./common.cjs");
const { splitFrontmatter, scalar, titleFromBody } = require("./frontmatter.cjs");

const PLAN_PATH = /(^|\/)(plans?|docs\/plans?|\.claude\/plans?|\.cursor\/plans?)\/.*\.md$/i;
const CODEX_PATH = /^\d{4}(\/\d{2}){0,2}$|^(\d{4}\/\d{2}\/\d{2}\/)?rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jsonl(\.zst)?$/;
const SESSION_EVENTS = new Set(["session_meta", "response_item", "event_msg"]);
const PLAN_PAYLOADS = new Set(["message", "item_completed"]);
const TEXT_PARTS = new Set([undefined, "text", "input_text", "output_text"]);
const MEDIA_PARTS = new Set(["input_image", "input_audio"]);
const MESSAGE_ROLES = new Set(["assistant", "user", "system", "developer", "tool"]);
const MAX_GAP_LINES = 10;

function cleanCursor(text) {
  const parsed = splitFrontmatter(text);
  if (!parsed.raw) return text.trim() + "\n";
  const privateKeys = ["name", "overview", "todos", "isProject"];
  if (!privateKeys.some((key) => new RegExp(`^${key}:`, "m").test(parsed.raw))) return text.trim() + "\n";
  const name = scalar(parsed.raw, "name");
  const body = parsed.body.trim();
  return `${body.startsWith("#") || !name ? "" : `# ${name}\n\n`}${body}\n`;
}

function planTitle(body) {
  return (String(body).match(/^#\s+(.+)$/m) || [])[1]?.trim().toLowerCase() || "";
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isNamed = (value) => typeof value === "string" && value.trim() !== "";

/**
 * A session log can be larger than one string can hold, so it is read a record at a time.
 * Yields the bytes of each line, or null for a line longer than `limit`, which is skipped without being held.
 */
function* records(file, limit) {
  const fd = fs.openSync(file, "r");
  const buffer = Buffer.allocUnsafe(1 << 20);
  let parts = [];
  let length = 0;
  const add = (bytes) => {
    length += bytes.length;
    if (length > limit) parts = [];
    else parts.push(Buffer.from(bytes));
  };
  const take = () => {
    const record = length > limit ? null : Buffer.concat(parts, length);
    parts = [];
    length = 0;
    return record;
  };
  try {
    for (let size; (size = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0;) {
      const chunk = buffer.subarray(0, size);
      let start = 0;
      // A newline byte never occurs inside a multi-byte UTF-8 character.
      for (let end; (end = chunk.indexOf(10, start)) !== -1; start = end + 1) {
        add(chunk.subarray(start, end));
        yield take();
      }
      add(chunk.subarray(start));
    }
    if (length) yield take();
  } finally {
    fs.closeSync(fd);
  }
}

/** Text of one content part, or undefined when it has an unsupported shape. Only known media parts may have no text. */
function partText(part) {
  if (!isObject(part)) return part;
  if (MEDIA_PARTS.has(part.type)) return "";
  return TEXT_PARTS.has(part.type) ? part.text : undefined;
}

/** Assistant text, split wherever a part has an unsupported shape so that no plan is joined across the hole. */
function assistantText(content) {
  const runs = [[]];
  for (const part of Array.isArray(content) ? content : [content]) {
    const text = Array.isArray(content) ? partText(part) : part;
    if (typeof text === "string") runs.at(-1).push(text);
    else runs.push([]);
  }
  return { texts: runs.map((run) => run.join("\n")), supported: runs.length === 1 };
}

/**
 * Messages held by one payload, each with the role that applies to its own content. A nested message without a role
 * takes the outer one, never the reverse. The outer message comes last, so its revision of a title wins.
 * A nested message is marked stray, and must not be read, when the payload already says what it holds: a typed message
 * has its own role and content, and a message from anyone else cannot contain an assistant reply.
 */
function messagesIn(payload) {
  const outer = { role: payload.role, content: payload.content };
  if (!isObject(payload.message)) return payload.type === "message" || outer.role !== undefined || outer.content !== undefined ? [outer] : [];
  const { role = outer.role, content } = payload.message;
  const stray = payload.type === "message" || (role === "assistant" && outer.role !== undefined && outer.role !== role);
  // Without content of its own, an outer message with the same role, or none, only wraps the nested one.
  const wrapper = !stray && (outer.content ?? null) === null && (outer.role === undefined || outer.role === role);
  return wrapper ? [{ role, content }] : [{ role, content, stray }, outer];
}

/**
 * What a record holds, going by its declared types: "message", "item" (a completed one) or "other". Undefined when
 * that cannot be told.
 */
function recordKind(event, payload, messages) {
  const { type, item } = payload;
  const carriesItems = event.type === "event_msg";
  // A plan payload without its envelope, or in the wrong one, is damaged. Any other named record is unrelated.
  if (!carriesItems && event.type !== "response_item") return PLAN_PAYLOADS.has(event.type) || PLAN_PAYLOADS.has(type) ? undefined : "other";
  if (type === undefined) {
    // Older records leave the type out, so exactly one known shape must be present.
    const hasItem = carriesItems && item !== undefined;
    if (hasItem === messages.length > 0) return undefined;
    return hasItem ? "item" : "message";
  }
  if (type === "message") return carriesItems ? undefined : "message";
  if (type === "item_completed") return carriesItems ? "item" : undefined;
  return isNamed(type) ? "other" : undefined;
}

/** Whether a record holds a Plan item or message that its kind does not allow. Such a plan is reported, never read. */
function hasMisplacedPlan(kind, payload, messages) {
  // An item_started event holds the same item before it is complete.
  const plan = isObject(payload.item) && payload.item.type === "Plan" && payload.type !== "item_started";
  if (plan && kind !== "item") return true;
  return messages.some(({ role, content, stray }) => kind === "message" ? stray : role === "assistant" && content !== undefined);
}

/**
 * Plans proposed in one Codex session log. Each record that cannot be evaluated goes to `onGap` as
 * { reason, detail, line } and reading continues. A gap never carries record contents.
 */
function proposedPlans(file, onGap = () => {}, maxRecordBytes = MAX_STRING_LENGTH) {
  const byTitle = new Map();
  let cwd = "";
  let line = 0;
  const gap = (reason, detail) => onGap({ reason, detail, line });
  const visit = (record) => {
    if (!record) return gap("unsupported", "record-too-large");
    if (!isUtf8(record)) return gap("malformed", "invalid-utf8");
    const text = record.toString("utf8");
    if (!text.trim()) return;
    let event;
    try { event = JSON.parse(text); } catch { return gap("malformed", "invalid-json"); }
    if (!isObject(event)) return gap("unsupported", "record-shape");
    const payload = isObject(event.payload) ? event.payload : {};
    if (!isNamed(event.type) || (SESSION_EVENTS.has(event.type) && payload !== event.payload)) {
      // This may have been a directory change, so later plans must not be matched by the previous one.
      if (event.type === "session_meta" || payload.cwd !== undefined) cwd = "";
      return gap("unsupported", "record-shape");
    }
    if (event.type === "session_meta") {
      // A missing or unusable directory must not leave later plans matched by the previous one. The Windows rule also accepts POSIX paths.
      const usable = typeof payload.cwd === "string" && path.win32.isAbsolute(payload.cwd);
      cwd = usable ? payload.cwd : "";
      if (!usable) gap("unsupported", "working-directory");
    }
    const messages = messagesIn(payload);
    const kind = recordKind(event, payload, messages);
    if (!kind || hasMisplacedPlan(kind, payload, messages)) gap("unsupported", "record-shape");
    const bodies = [];
    if (kind === "item") {
      const { item } = payload;
      if (!isObject(item) || !isNamed(item.type)) gap("unsupported", "completed-item");
      else if (item.type === "Plan") {
        if (typeof item.text === "string") bodies.push(item.text);
        else gap("unsupported", "plan-text");
      }
    }
    if (kind === "message") {
      const damage = new Set();
      for (const { role, content, stray } of messages) {
        if (stray) continue;
        if (role === "assistant") {
          const { texts, supported } = assistantText(content);
          if (!supported) damage.add("message-content");
          for (const text of texts) for (const match of text.matchAll(/<proposed_plan>\s*([\s\S]*?)\s*<\/proposed_plan>/g)) bodies.push(match[1]);
        } else if (!MESSAGE_ROLES.has(role)) damage.add("message-role");
      }
      for (const detail of damage) gap("unsupported", detail);
    }
    for (const plan of bodies) {
      const body = `${plan.trim()}\n`;
      const title = planTitle(body);
      if (title) byTitle.set(title, { body, cwd });
    }
  };
  try {
    for (const record of records(file, maxRecordBytes)) {
      line++;
      visit(record);
    }
  } catch (error) {
    if (!error.code) throw error;
    line++;
    gap("unreadable", error.code);
  }
  return [...byTitle.values()];
}

/** Dated Codex paths hold only a timestamp and an ID. Any other name may be private, so only its hash is reported. */
function sourceLabel(relative) {
  const name = slash(relative);
  return !name || CODEX_PATH.test(name) ? name || "." : `sha256:${digest(name).slice(0, 12)}`;
}

/** Collects what discovery could not evaluate, grouped so one damaged file cannot grow the result without bound. */
function coverageLog() {
  const gaps = new Map();
  return {
    add(store, file, { reason, detail, line }) {
      const source = sourceLabel(path.relative(store.dir, file));
      const key = JSON.stringify([store.label, source, reason, detail]);
      const gap = gaps.get(key) || { store: store.label, source, reason, detail, count: 0, lines: [] };
      gap.count++;
      if (line && gap.lines.length < MAX_GAP_LINES) gap.lines.push(line);
      gaps.set(key, gap);
    },
    result: () => ({ complete: gaps.size === 0, gaps: [...gaps.values()] }),
  };
}

function sourceTimestamp(source) {
  const text = String(source?.source || source || "");
  const rollout = text.match(/rollout-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/);
  if (rollout) {
    const ms = Date.parse(`${rollout[1]}-${rollout[2]}-${rollout[3]}T${rollout[4]}:${rollout[5]}:${rollout[6]}Z`);
    if (!Number.isNaN(ms)) return ms;
  }
  if (text.startsWith("/") || text.includes(path.sep)) {
    try {
      if (fs.existsSync(text)) return fs.statSync(text).mtimeMs;
    } catch {}
  }
  return 0;
}

function latestSourceMs(item) {
  return Math.max(0, ...(item.sources || []).map(sourceTimestamp));
}

function normalizeTitle(title) {
  return String(title || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function collapseByTitle(items) {
  const groups = new Map();
  for (const item of items) {
    const key = normalizeTitle(item.title) || item.digest;
    const prev = groups.get(key);
    if (!prev || latestSourceMs(item) > latestSourceMs(prev) || (latestSourceMs(item) === latestSourceMs(prev) && item.body.length > prev.body.length)) {
      groups.set(key, item);
    }
  }
  return [...groups.values()];
}

function association(body, sourceCwd, repo) {
  const normalizedRoot = slash(repo.root).toLowerCase();
  const text = body.toLowerCase();
  if (typeof sourceCwd === "string" && sourceCwd && path.resolve(sourceCwd) === repo.root) return { state: "matched", reasons: ["session cwd"] };
  const reasons = [];
  if (text.includes(normalizedRoot)) reasons.push("repository path");
  if (repo.slug && text.includes(repo.slug)) reasons.push("GitHub repository");
  const grounded = repo.tracked.filter((item) => item.includes("/") && text.includes(item.toLowerCase())).slice(0, 3);
  if (grounded.length) reasons.push(`tracked paths: ${grounded.join(", ")}`);
  if (reasons.length) return { state: "matched", reasons };
  if (text.includes(path.basename(repo.root).toLowerCase())) return { state: "ambiguous", reasons: ["repository basename only"] };
  return { state: "unmatched", reasons: [] };
}

function fromMarkdown(file, tool, repo, repoLocal = false) {
  const raw = fs.readFileSync(file, "utf8");
  const body = tool === "cursor" ? cleanCursor(raw) : raw.trim() + "\n";
  const matched = repoLocal ? { state: "matched", reasons: ["repository-local plan"] } : association(body, "", repo);
  return candidate(body, tool, file, matched);
}

function candidate(body, sourceTool, source, matched) {
  const hash = digest(body);
  return {
    id: hash.slice(0, 16), digest: hash, title: titleFromBody(body, path.basename(source, path.extname(source))),
    body, source_tool: sourceTool, sources: [{ tool: sourceTool, source }], association: matched.state, reasons: matched.reasons,
  };
}

function gitHistoryPlans(repo) {
  const names = git(["log", "--all", "--format=", "--name-only", "--", "plans", "docs/plans", ".claude/plans", ".cursor/plans"], repo.root)
    .split(/\r?\n/).filter((name) => PLAN_PATH.test(slash(name)));
  const seen = new Set();
  const out = [];
  for (const name of names) {
    if (seen.has(name)) continue;
    seen.add(name);
    const commits = git(["log", "--all", "--format=%H", "--", name], repo.root).split(/\r?\n/).filter(Boolean);
    for (const commit of commits) {
      const body = git(["show", `${commit}:${name}`], repo.root);
      if (body) out.push(candidate(body.trim() + "\n", "repository-history", `git:${commit}:${name}`, { state: "matched", reasons: ["repository Git history"] }));
    }
  }
  return out;
}

function auditedDigests(root) {
  const found = new Set();
  for (const file of walk(path.join(root, "wiki"), (name) => name.endsWith(".md"))) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(/(?:^digest:\s*["']?([a-f0-9]{32,64})|<!--\s*plan:([a-f0-9]{32,64})\s*-->)/gmi)) found.add(match[1] || match[2]);
  }
  return found;
}

function discover(root, extraDirs = [], options = {}) {
  const home = process.env.WIKI_HOME ? path.resolve(process.env.WIKI_HOME) : os.homedir();
  const repo = { root: path.resolve(root), slug: remoteSlug(root), tracked: git(["ls-files"], root).split(/\r?\n/).filter(Boolean) };
  const all = [];
  const cutoff = options.sinceDays ? Date.now() - options.sinceDays * 86400000 : 0;
  const recent = (file) => !cutoff || fs.statSync(file).mtimeMs >= cutoff;
  const coverage = coverageLog();
  const evaluated = new Set(); // Files that were read, or whose read failure was reported.
  const read = (store, extensions, visit) => {
    const unreadable = (file, error) => {
      if (!error.code) throw error;
      coverage.add(store, file, { reason: "unreadable", detail: error.code });
    };
    for (const file of walk(store.dir, (name) => extensions.some((extension) => name.endsWith(extension)), unreadable)) {
      try {
        if (!recent(file)) continue;
        visit(file);
      } catch (error) { unreadable(file, error); }
      evaluated.add(file);
    }
  };
  const localStores = ["plans", "docs/plans", ".claude/plans", ".cursor/plans"].map((dir) => ({ label: `repository ${dir}`, dir: path.join(root, dir) }))
    .concat(extraDirs.map((dir, index) => ({ label: `--plans-dir ${index + 1}`, dir: path.resolve(root, dir) })));
  for (const store of localStores) read(store, [".md"], (file) => all.push(fromMarkdown(file, "repository", repo, true)));
  for (const tool of ["claude", "cursor"]) read({ label: `${tool} plans`, dir: path.join(home, `.${tool}`, "plans") }, [".md"], (file) => all.push(fromMarkdown(file, tool, repo)));
  for (const name of ["sessions", "archived_sessions"]) {
    const store = { label: `codex ${name}`, dir: path.join(home, ".codex", name) };
    read(store, [".jsonl", ".jsonl.zst"], (file) => {
      if (file.endsWith(".zst")) {
        // Codex briefly keeps both forms while it compresses a cold session. The plain one sorts first, so it was already handled.
        if (!evaluated.has(file.slice(0, -".zst".length))) coverage.add(store, file, { reason: "unsupported", detail: "compressed-session" });
        return;
      }
      for (const plan of proposedPlans(file, (gap) => coverage.add(store, file, gap))) all.push(candidate(plan.body, "codex", file, association(plan.body, plan.cwd, repo)));
    });
  }
  if (!cutoff) all.push(...gitHistoryPlans(repo));
  const excluded = auditedDigests(root);
  const byDigest = new Map();
  for (const item of all) {
    if (excluded.has(item.digest)) continue;
    const previous = byDigest.get(item.digest);
    if (!previous) byDigest.set(item.digest, item);
    else {
      for (const source of item.sources) if (!previous.sources.some((existing) => existing.tool === source.tool && existing.source === source.source)) previous.sources.push(source);
      if (previous.association !== "matched" && item.association === "matched") {
        previous.association = item.association;
        previous.reasons = item.reasons;
      }
    }
  }
  const candidates = collapseByTitle([...byDigest.values()]).sort((a, b) => a.id.localeCompare(b.id));
  const counts = { matched: 0, ambiguous: 0, unmatched: 0 };
  for (const item of candidates) counts[item.association]++;
  return { version: 1, repository: repo, summary: { total: candidates.length, ...counts }, coverage: coverage.result(), candidates };
}

module.exports = { cleanCursor, proposedPlans, discover, association, collapseByTitle, normalizeTitle };
