---
topics: [maintainer-workflow]
plans: [2027-01-01-keep-template-guidance-out-of-installed-projects-df71898f82.md]
issue: 'https://github.com/jfusco/context-wiki/issues/93'
issues: ['https://github.com/jfusco/context-wiki/issues/93']
---

# Keep template guidance out of installed projects

[Issue #93](https://github.com/JFusco/context-wiki/issues/93) identifies the change.

The [maintainer guide](../../assets/AGENTS.md) stays above the copied tree. Receiving projects retain their own instructions. The installer owns the wiki block and the updater delegates to it.

## Verification

`scripts/instructions.test.cjs` checks placement and imports. `scripts/unit.test.cjs` exercises installation and two updates in a disposable recipient. The validation suite covers clean installation, managed file conflicts and protected paths.

See the [maintained decision](../topics/maintainer-workflow.md) and [executed plan](../plans/2027-01-01-keep-template-guidance-out-of-installed-projects-df71898f82.md).
