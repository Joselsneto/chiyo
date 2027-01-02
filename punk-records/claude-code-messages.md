# Who said what in a Claude Code session

Checked in 213 real files, of up to 368 MB. Where the files are is in `claude-code-sessions.md`.

- A `user` line is not always the person. Recent versions say who wrote it in `origin.kind`: `human`,
  `task-notification` or `peer` (another agent). Without `origin`, go by the text: what is internal
  starts with a tag or a bracket.
- Even a `human` line can have `<system-reminder>` blocks around what was typed.
- **A text from the agent is not always the end of its turn.** Only `stop_reason: "end_turn"` is: with
  `tool_use` it goes on. An error, such as a usage limit, is written as if the agent had said it, with
  `<synthetic>` as its `model`.
- **A usage limit says when it ends:** that line has `apiError: "usage_limit_reached"` and
  `quotaLimits.resetsAt`, in seconds. The time in the text is rounded and in the person's time zone.
  A plain 429 has neither, and is retried by Claude Code itself.
- A slash command is a `user` line with `<command-name>` and `<command-args>`, in any order.
- **What is typed while the agent works is not a `user` line.** It is an `attachment` of type
  `queued_command`, with `commandMode: "prompt"`. Notifications and other agents use the same type.
- The answer to `AskUserQuestion` is in `toolUseResult.answers`, next to the `tool_result`.
- `isCompactSummary` marks the summary that replaces an old conversation. What it summarizes is still
  earlier in the file.
- The person's last request was in the last 512 KB in about 75% of the files and in the last 2 MB in
  95%. The furthest was 9.7 MB away.
- A single line reached 2.6 MB. Almost all of it is inside a few long texts, so cutting those keeps the
  line readable. The longest thing an agent said had 10,804 characters.
