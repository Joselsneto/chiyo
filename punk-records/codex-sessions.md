# How to read Codex sessions

Checked in 62 real files (versions 0.117 to 0.140) and, where noted, in the `openai/codex` source.

- They live in `~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`. The `CODEX_HOME` variable
  changes the root. A resumed session stays in the folder of the day it was created: go by the
  modification time.
- Each line is `{timestamp, type, payload}`. The first is always `session_meta`, with `id`, `cwd`,
  `git.branch`, `source` and the whole system prompt (15 to 35 KB).
- `session_meta` comes back in the middle of the file, sometimes with another branch. In a fork
  the parent's headers come along too (source), so check the `id`.
- A turn goes from `event_msg/task_started` to `task_complete`, or `turn_aborted` if the person
  interrupts. The last of these marks gives the state. The last line does not: a background
  command writes after the end.
- A question to the person is the `request_user_input` tool: a `function_call` with no
  `function_call_output` of the same `call_id` until the answer comes.
- Approval requests are not recorded (source: `rollout/src/policy.rs`). As with Claude Code,
  silence is all there is to go by.
- Title: use the `response_item` messages with role `user`. The `user_message` event looks better,
  but new versions no longer record it (source, "paginated" threads).
- Codex adds context with that same role, inside tags (`<environment_context>`, `<turn_aborted>`)
  or under `# AGENTS.md instructions`. The desktop app puts attachments before the request, which
  starts at `## My request for Codex:`.
- Child threads are files like any other, with `source: {"subagent": ...}` or `{"internal": ...}`
  instead of a name such as `"cli"`, `"vscode"` or `"exec"` (source: none in the files checked).
- The desktop app puts worktrees in `~/.codex/worktrees/<hash>/<folder>`. Once one is deleted, its
  path does not tell which project it was, as two can have the same folder name.
- Archived sessions move to `archived_sessions/`. Files older than 7 days may be compressed to
  `.jsonl.zst` (source).
