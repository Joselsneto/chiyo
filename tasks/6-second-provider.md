# Read Codex sessions

## Goal
Show Codex sessions next to the Claude Code ones. This also proves that `src/providers/` can
handle more than one provider.

## Constraints
- One file per provider. Nothing Codex-specific outside it and the Rust reader.
- Check the format in real sessions before writing the reader, and note it in `punk-records/`.
- Each session shows which provider it belongs to.

## Acceptance
- [ ] Tests with real lines, without personal data.
- [ ] People who do not use Codex see no difference.
- [ ] `pnpm check` green.
