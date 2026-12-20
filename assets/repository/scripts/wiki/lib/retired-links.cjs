"use strict";

// Use the bundled CommonMark parser so strict migration handles escaped links, nested
// containers, comments, code spans and reference definitions consistently. Headless
// navigation continues to use the historical relationship extractor.
const MarkdownIt = require("./vendor/markdown-it.cjs");
const markdown = MarkdownIt("commonmark", { html: true });

function obsidianLink(state, silent) {
  if (state.src.slice(state.pos, state.pos + 2) !== "[[") return false;
  const match = /^\[\[([^[\]\r\n]+)\]\]/.exec(state.src.slice(state.pos));
  if (!match) return false;
  if (!silent) state.push("obsidian_link", "", 0).content = match[1].split(/\\*\|/, 1)[0].trim();
  state.pos += match[0].length;
  return true;
}

function obsidianComment(state, silent) {
  if (state.src.slice(state.pos, state.pos + 2) !== "%%") return false;
  const end = state.src.indexOf("%%", state.pos + 2);
  if (end < 0) return false;
  if (!silent) state.push("obsidian_comment", "", 0).meta = { start: state.pos };
  state.pos = end + 2;
  return true;
}

function startsCommentInParagraph(state, line, endLine) {
  // The paragraph terminator is called before the block parser consumes the
  // paragraph. Let the inline parser distinguish an opener from a code span or
  // the closing marker of an inline comment. A synthetic delimiter makes an
  // opener that spans a blank line visible to the inline tokenizer.
  const prefix = state.getLines(state.line, line, state.blkIndent, true);
  let paragraphEnd = line + 1;
  while (paragraphEnd < endLine && !state.isEmpty(paragraphEnd)) paragraphEnd++;
  const continuation = state.getLines(line, paragraphEnd, state.blkIndent, false);
  const start = prefix.length + continuation.match(/^\s*/)[0].length;
  const tokens = [];
  state.md.inline.parse(prefix + continuation + "\n%%", state.md, state.env, tokens);
  return tokens.some(token => token.type === "obsidian_comment" && token.meta.start === start);
}

// In the CommonMark preset, the final block rule is the paragraph fallback.
const parseParagraph = markdown.block.ruler.getRules("").at(-1);

function obsidianCommentBlock(state, startLine, endLine, silent) {
  const start = state.bMarks[startLine] + state.tShift[startLine];
  if (state.sCount[startLine] - state.blkIndent >= 4 || state.src.slice(start, start + 2) !== "%%") return false;
  const end = state.src.indexOf("%%", start + 2);
  if (end < 0 || end >= state.eMarks[endLine - 1]) return false;
  let lastLine = startLine;
  while (lastLine < endLine && state.eMarks[lastLine] < end + 2) lastLine++;
  // Same-line comments are inline syntax; preserve any surrounding text.
  if (lastLine === startLine || lastLine >= endLine) return false;
  if (silent) return state.parentType === "paragraph" && startsCommentInParagraph(state, startLine, endLine);
  state.line = lastLine + 1;
  const remainder = state.skipSpaces(end + 2);
  if (remainder < state.eMarks[lastLine]) {
    // Resume normal block parsing on the closing line so links can span later lines.
    state.bMarks[lastLine] = remainder;
    state.tShift[lastLine] = 0;
    state.sCount[lastLine] = state.blkIndent;
    state.line = lastLine;
    parseParagraph(state, lastLine, endLine);
  }
  return true;
}

markdown.inline.ruler.before("text", "obsidian_comment", obsidianComment);
markdown.inline.ruler.after("link", "obsidian_link", obsidianLink);
// Standalone comments begin at block boundaries. Inline parsing handles paragraphs.
markdown.block.ruler.before("fence", "obsidian_comment", obsidianCommentBlock, { alt: ["paragraph"] });

function collectTokens(tokens, result) {
  for (const token of tokens) {
    if (token.type === "link_open") result.markdown.push(token.attrGet("href"));
    if (token.type === "image") result.markdown.push(token.attrGet("src"));
    if (token.type === "obsidian_link") result.obsidian.push(token.content);
    if (token.children) collectTokens(token.children, result);
  }
}

function propertyLinks(raw) {
  // Obsidian property values may contain quoted links and section fragments.
  // Strip YAML comments outside quoted values; keep the authored scalar values.
  const text = raw.replace(/(?:^|[:[,{]|^[ \t]*-)[ \t]*("(?:\\[\s\S]|[^"\\])*"|'(?:''|[^'])*')|(?:^|[ \t])#[^\r\n]*/gm,
    (match, quoted) => quoted ? match : "");
  const result = { markdown: [], obsidian: [] };
  // YAML quoting is independent of CommonMark, so scan wikilinks as property values.
  for (const match of text.matchAll(/\[\[([^[\]\r\n]+)\]\]/g)) {
    result.obsidian.push(match[1].split(/\\*\|/, 1)[0].trim());
  }
  return result;
}

function retiredLinkCandidates({ raw, body, archivedPlan = false }) {
  const result = propertyLinks(raw);
  if (archivedPlan) return result;
  const env = {};
  collectTokens(markdown.parse(body, env), result);
  for (const reference of Object.values(env.references || {})) result.markdown.push(reference.href);
  return result;
}

module.exports = { retiredLinkCandidates };
