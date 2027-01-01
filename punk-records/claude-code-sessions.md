# How to read Claude Code sessions

- They live in `~/.claude/projects/<folder>/<session>.jsonl`, one line per event. The
  `CLAUDE_CONFIG_DIR` variable changes the root.
- `<folder>` is the project path with everything that is not a letter or digit replaced by `-`.
- Each git worktree has its own folder. Unless all of them are read, parallel agents disappear.
- Subagents write to `<session>/subagents/`. The main session can look finished while they are
  still working.
- The format is undocumented and can change. An unknown line is ignored, never an error.
- The file alone cannot tell "asking for permission" from "slow command". Today that is a guess
  based on how long it has been silent. The right way is Claude Code hooks.
