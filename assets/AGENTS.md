# Template maintenance

Follow the [root rules](../AGENTS.md#change-rules). Keep these instructions
above `repository/`. Files inside that directory can be copied to the same
relative path in another project.

- Edit `repository/scripts/wiki/` for shipped wiki commands. Check the
  installed `scripts/wiki/` copy in a disposable recipient. Match changes
  in `repository/.github/workflows/` to the GitHub installation mode and its
  workflow tests. Preserve existing hooks and their failure status.
- `repository/wiki/plans/INDEX.md` seeds an absent ledger. Its subsequent
  content belongs to the recipient. Preserve checksum checks and conflicts
  for managed assets. Never refresh a checksum to accept an unexplained edit.
- The installer builds the wiki block in `AGENTS.md` and handles the
  `CLAUDE.md` import. Preserve standalone imports, unrelated blocks and
  project instructions, including nested pairs. Keep repository policy
  and templates for local contributors out of recipient instructions.
- Exercise clean installation, a repeated update, a locally edited managed
  file and protected paths including symlinks. Check both status and file
  contents. Use `scripts/unit.test.cjs` for focused behavior and
  `scripts/test.cjs` for full installation scenarios. Run the
  [validation commands](../AGENTS.md#validation) from the root.
