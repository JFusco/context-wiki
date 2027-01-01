---
status: "implemented"
executed: true
evidence: ["`scripts/instructions.test.cjs` checks placement and imports. `scripts/unit.test.cjs` exercises installation and two updates in a disposable recipient. The validation suite covers clean installation, managed file conflicts and protected paths."]
source_tool: "repository"
source: "https://github.com/JFusco/context-wiki/issues/93"
topics: ["maintainer-workflow"]
digest: "df71898f8249ad2de5679914566058c25b84e9fb1deafa6697f6d4c9d0861907"
---

# Keep template guidance out of installed projects

Route installer and fixture reviews to the parent of the copied tree. Exercise the real installer and updater against project and accessibility guidance at two levels. Preserve installed assets and delivery ownership.
