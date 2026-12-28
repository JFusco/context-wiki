"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { REQUIRED_CHECKS, validatePullRequestBody } = require("./validate_pr_body.cjs");

function validBody() {
  return `## Summary

Standardize deterministic Git delivery for review.

## Linked issue

Closes #123

## Changes

- Add the canonical pull request contract.

## Verification

- pnpm run verify:ci passed locally.

## Risk and rollback

- Risk: Existing pull requests must adopt the required structure.
- Rollback: Revert the delivery-tooling commit.

## Checklist

${REQUIRED_CHECKS.map((item) => `- [x] ${item}`).join("\n")}
`;
}

test("the canonical pull request body passes", () => {
  assert.deepEqual(validatePullRequestBody(validBody()), []);
});
test("incomplete pull request bodies fail", () => {
  const body = validBody()
    .replace("Closes #123", "Related #123")
    .replace("- Risk: Existing pull requests must adopt the required structure.", "- Risk: <!-- placeholder -->")
    .replace(`- [x] ${REQUIRED_CHECKS[0]}`, `- [ ] ${REQUIRED_CHECKS[0]}`);
  const errors = validatePullRequestBody(body);
  assert.ok(errors.some((error) => error.startsWith("Linked issue must")));
  assert.ok(errors.some((error) => error.includes("nonempty \`Risk:\`")));
  assert.ok(errors.some((error) => error.includes(REQUIRED_CHECKS[0])));
});

test('Renovate follows both verified Commitlint pins', () => {
  const config = require('../renovate.json');
  const manifest = require('../package.json');
  const rule = config.packageRules.find(item => item.matchPackageNames?.includes('@commitlint/cli'));
  assert.deepEqual(rule.matchManagers, ['npm']);
  assert.deepEqual(rule.matchPackageNames, ['@commitlint/cli', '@commitlint/config-conventional']);
  for (const name of rule.matchPackageNames) {
    assert.equal(rule.allowedVersions, manifest.devDependencies[name]);
  }
});

const { isPinCourierPR } = require('./is-pin-courier-pr.cjs');


const repository = 'JFusco/context-wiki';
const pull = () => ({
  draft: false,
  user: { login: 'pin-courier[bot]', id: 351979519, type: 'Bot' },
  head: { ref: 'renovate/npm-minor-and-patch', repo: { full_name: repository } },
  base: { ref: 'main', repo: { full_name: repository } },
});

test('only the installed Pin Courier App on its own ready Renovate branch gets a metadata exception', () => {
  assert.equal(isPinCourierPR(pull(), repository), true);
  for (const mutate of [
    (p) => { p.draft = true; },
    (p) => { p.user.login = 'other[bot]'; },
    (p) => { p.user.id = 1; },
    (p) => { p.user.type = 'User'; },
    (p) => { p.head.repo.full_name = 'someone/fork'; },
    (p) => { p.head.ref = 'codex/95-migration'; },
    (p) => { p.base.ref = 'other'; },
    (p) => { p.base.repo.full_name = 'someone/fork'; },
  ]) {
    const p = pull();
    mutate(p);
    assert.equal(isPinCourierPR(p, repository), false);
  }
  assert.equal(isPinCourierPR(undefined, repository), false);
  assert.equal(isPinCourierPR(pull(), ''), false);
});

test('metadata guard runs on the merge result and affects only body validation', () => {
  const workflow = require('node:fs').readFileSync(require('node:path').join(__dirname, '../.github/workflows/commitlint.yml'), 'utf8');
  assert.doesNotMatch(workflow, /^\s*ref:/m);
  assert.match(workflow, /node scripts\/is-pin-courier-pr\.cjs\s+- name: Validate PR body\s+if: .*steps\.pin_courier\.outputs\.trusted != 'true'/);
  assert.equal(workflow.split('outputs.trusted').length, 2);
  assert.match(workflow, /--from .*pull_request\.base\.sha.*--to .*pull_request\.head\.sha/);
});
