# How to read Claude Code sessions

- They live in `~/.claude/projects/<folder>/<session>.jsonl`, one line per event. The
  `CLAUDE_CONFIG_DIR` variable changes the root.
- `<folder>` is the project path with everything that is not a letter or digit replaced by `-`.
- Each git worktree has its own folder. Unless all of them are read, parallel agents disappear.
- Sessions outlive their worktree, but `git worktree list` forgets it. The ones Claude Code creates
  are in `<project>/.claude/worktrees/`, so their folder name starts with the project's. Do not go by
  the `cwd` in the lines: it changes in the middle of a session, and can start as the main copy.
- Subagents write to `<session>/subagents/`. The main session can look finished while they are
  still working.
- The format is undocumented and can change. An unknown line is ignored, never an error.
- The file alone cannot tell "asking for permission" from "slow command". `claude agents --json`
  can: it is [documented](https://code.claude.com/docs/en/agent-view#read-session-state-from-a-script),
  takes about 0.1 s and covers the terminal, the desktop app and `--bg`. No hooks needed.
- It only lists running sessions. For the others, or if the command fails, the state is still a
  guess from the file and how long it has been silent.
- In its answer, `state` only exists for background sessions. An `idle` one can still be `working`
  (between steps) or `blocked` (needs the person, as when the login has expired).
- **A `--bg` session that hits a usage limit is `blocked` too**, not finished. On 2.1.358 it was still
  there a minute after the limit ended, without going on by itself.
- A command left running in the background keeps its session `busy`, with `state: done`.
- **An idle background session holds about 80 MB, not the 200 to 250 MB that `ps` shows:** most of
  those are shared with the others. `footprint -p <pid>` tells them apart. Its `bg-pty-host` holds 18 MB.
- `claude stop` writes metadata to the file, so a newer modification time is not always news. It also
  throws out a terminal that had the session open with `claude attach`.
- Large metadata lines push the person's request far from the end of the file. For the title, use
  the `last-prompt` lines: they repeat the request (up to 200 characters) close to the end. It was
  never more than 23 KB away in 53 finished files. `lastPrompt` is `null` until someone types.
- While a reply is on its way, metadata or one huge tool result can fill the whole end of the file,
  with no message in it. In 207 real files it happened 1,498 times: at least 1 s in 756 of them and
  5 s in 222. A message was never more than 6 MB back.
- Metadata lines reach the disk about 0.1 s after their `timestamp`, but replies take seconds. Time
  between two timestamps is not time between two writes: watch the live file to measure that.
