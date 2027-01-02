# Decisions and their reasons

- **Tauri, not Electron:** the app stays open all day, so it has to be light.
- **Read before controlling:** Chiyo started by only reading what Claude Code and GitHub already
  record. Now that the reading is reliable it also starts and answers sessions, by handing the
  prompt to the provider's command line. It still never writes to a project or a session by itself.
- **All work becomes a PR, and the merge is the owner's:** the PR is the screen's unit of work.
  That is why Noodle, which merges locally into the main branch, was ruled out.
- **pstack as the orchestrator:** instead of building one, we use the `autopilot-stack` playbook,
  which stops at "PR verified".
- **CI on Linux, not macOS:** GitHub can run out of macOS machines, and then a job fails without
  ever running. In exchange, CI does not see problems that only happen on macOS: `pnpm check` and
  the real app on a Mac are what cover those.
- **One way to open a session:** a dialog over the board, from the waiting list or from a card. Inside
  the card there is only the width of a column. It also replaced the form for replies.
- **"Verified" is a label plus a commit status:** the label alone outlives new commits, and GitHub
  does not say reliably when a commit was pushed. A commit status belongs to one commit.
