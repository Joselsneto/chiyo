# How much is left of Claude Code's usage limits

Checked on 2.1.358, with a Max plan.

- `claude -p --input-format stream-json --output-format stream-json --verbose` answers a `control_request`
  with the subtype `get_usage`, without any prompt. It takes 1 s, spends no tokens and is **undocumented**.
  `rate_limits.limits` lists each limit with its `percent` used, `resets_at` and, for one model, `scope`.
- `skip_behaviors` leaves out a report about the person's habits.
- **It runs the person's `SessionStart` and `SessionEnd` hooks**, and starts connecting to their MCP servers.
  `--settings={"disableAllHooks":true}` and `--strict-mcp-config` avoid it. `--bare` is not an option: it
  does not read the sign-in.
- **With `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` it does not ask Anthropic.** It answers in 0.1 s with what
  it kept from before, and sometimes without `limits`. `shell.rs` sets it for everything else. Without a
  network it does the same, and nothing in the answer tells.
- Without that variable, each call also uploads hundreds of KB of telemetry, to Anthropic and to Datadog.
  `DISABLE_TELEMETRY` and `DISABLE_ERROR_REPORTING` stop it, and the numbers still come fresh.
- Signed out, `rate_limits` is `null`, without an error.
- `claude -p "/usage"` gives the same numbers, also for free, but as text with times such as "6:50pm".
- The only documented way is `rate_limits` in the status line's input, for a script in the person's
  settings, and only after a session's first answer.
