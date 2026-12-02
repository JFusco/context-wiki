---
status: "implemented"
executed: true
evidence: ["scripts/reconciliation-output.test.cjs"]
source_tool: "Codex"
source: "https://github.com/JFusco/context-wiki/issues/35"
topics: ["repository-automation"]
digest: "0614b1f23449a55371197b80441aa14a45952be0c0032820f6816335636924e7"
---

# Preserve piped reconciliation summaries

Reproduce truncation in a slow pipe with success and partial-error batches. Allow the canonical CLI to drain output using its existing return code, synchronize the self-hosted copy and checksum, and verify the final result, counts, and exit status for both batches.
