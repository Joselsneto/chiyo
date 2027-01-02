# How to send prompts to Claude Code

- `claude --bg -- <prompt>` starts a session that outlives whoever started it. It answers in about
  1 s, and the session's file appears within another second.
- **Its PATH is the one of the process that started it.** From an app opened in Finder, the agent
  does not find `node`, `pnpm` or `cargo`. That is why `shell.rs` asks the person's shell for it.
- It refuses a folder where the person never accepted the trust prompt. With an empty prompt it
  starts an idle session, without an error.
- To continue one, use `claude --bg --resume <id>`, with no other option: any option, or a session
  whose process is alive, makes a copy instead. `claude stop <id>` first avoids the copy.
- **A session open in a terminal or in the desktop app cannot be continued from outside.** `--bg`
  makes a copy. `-p --resume` writes to the same file, but the open window never finds out.
- While one waits for permission, a prompt cancels the action. Only the terminal can approve it:
  `claude --resume <id>` shows the pending request.
- With an id that does not exist, `--bg --resume` says it worked.
