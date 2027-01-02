# How to send prompts to Claude Code

- `claude --bg -- <prompt>` starts a session that outlives whoever started it. It answers in about
  1 s, and the session's file appears within another second.
- **Its PATH is the one of the process that started it.** From an app opened in Finder, the agent
  does not find `node`, `pnpm` or `cargo`. That is why `shell.rs` asks the person's shell for it.
- It prints `backgrounded · 6ceeb272 · Name`: the first 8 digits of the session's id.
- **Started inside a worktree, it goes on in it**, on the same branch, and makes no other. Started in
  the project's folder, the agent makes its own before its first edit, and the session's file moves
  to that worktree's folder.
- `claude stop` takes those 8 digits too, and says it worked for a session it already stopped. The
  worktree it made stays, even with another agent in it, and locked: `git worktree unlock` it first.
- It refuses a folder where the person never accepted the trust prompt. With an empty prompt it
  starts an idle session, without an error.
- A new git repository inside a trusted one is not trusted either, so an agent cannot try `--bg` in a
  throwaway folder until the owner accepts the prompt there.
- **`--model` and `--effort`, on 2.1.358:** `--bg --model=haiku` works. The rest was seen only with
  `-p`: an unknown effort is ignored with a warning and the session runs. An unknown model starts the
  session, which then ends with the reason as its only answer. Haiku takes `max` without a warning.
  Each `assistant` line in the file says the `message.model` and `effort` it used.
- To continue one, use `claude --bg --resume <id>`, with no other option: any option, or a session
  whose process is alive, makes a copy instead. `claude stop <id>` first avoids the copy. It keeps
  the `--model` and `--settings` the session was started with.
- To see what it does at a usage limit without reaching one, `--settings` can give one session an
  `ANTHROPIC_BASE_URL` of a local server that answers 429 with the `anthropic-ratelimit-unified-*`
  headers, and a made-up `CLAUDE_CODE_OAUTH_TOKEN`.
- **After `claude stop`, wait before resuming.** If a terminal had it open with `claude attach`, or
  with `claude --resume`, resuming within 0.1 s still made a copy. After 1.5 s it did not. Nothing in
  `claude agents --json` tells that a terminal is attached.
- `--bg` prints the id of the session that got the prompt. Another id means it went to a copy.
- **A session open in a terminal or in the desktop app cannot be continued from outside.** `--bg`
  makes a copy. `-p --resume` writes to the same file, but the open window never finds out.
- While one waits for permission, a prompt cancels the action. Only the terminal can approve it:
  `claude --resume <id>` shows the pending request.
- **The pending question is often missing from the session's file** (2 of 3 tries with
  `AskUserQuestion` on 2.1.358, and some permission requests), and it is lost if the process is stopped. The agent then gets an
  answer to something it does not remember asking. Check that the file has it before sending.
- Some commands, such as `/context`, leave neither the prompt nor an answer in the file as messages.
  After that one the session stayed `idle` with `state: working`, as if it never ended.
- With an id that does not exist, `--bg --resume` says it worked.
