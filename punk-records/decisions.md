# Decisions and their reasons

- **Tauri, not Electron:** the app stays open all day, so it has to be light.
- **Read before controlling:** Chiyo started by only reading what Claude Code and GitHub already
  record. Now that the reading is reliable it also starts and answers sessions, by handing the
  prompt to the provider's command line. It still never writes to a project or a session by itself.
- **In a factory, one click sends many prompts:** the person's click starts a run, and the belts
  they drew send the next prompts, because asking at each step would not be automation. What keeps it
  in hand: each agent has the person's own permissions and no more, works at most 3 times by itself,
  and a missing or failed result stops and asks. Nothing is guessed.
- **A backlog goes one task at a time, and one that waits for the person holds the rest:** skipping it
  would leave two runs open in one factory, and what stopped one task often stops the next. The task
  leaves the backlog in the same save that starts its run, so it is never lost or started twice.
- **The result of each backlog task waits on the board:** a newer session usually means that the person
  followed the older one, but here it was Chiyo that started it.
- **A step that may have started is never started again by Chiyo:** two agents doing the same work is
  worse than a run that waits. So "starting" is saved first, and only the person can retry.
- **A usage limit is the only failure that Chiyo gets over by itself:** it says when it ends, and the
  run was already started by the person. Chiyo continues the same session instead of starting
  another: nothing is done twice, and what was done before the limit is not lost.
- **What is left of the limits comes from `claude`, not from Anthropic's API:** calling the API would mean
  reading the person's credentials. The status line is the documented way to get it, but Chiyo would
  have to change their settings. See `claude-code-limits.md`.
- **A start at a set time is skipped, never made up for:** the person expects agents at that hour and not
  when the computer wakes up. The day is saved with the run, before any agent starts, so that another
  Chiyo, a restart or a new time cannot start it again.
- **What a step spent is read once, from the whole file, when its result is taken:** adding it up at each
  refresh would miss what was written while Chiyo was closed or reading less often. If any part is
  missing nothing is shown, because a smaller number looks right.
- **Nobody waits for a belt that closes a loop:** if loops counted, two builders whose reviewer sends
  work back to both would wait for each other and work one after the other.
- **All work becomes a PR, and the merge is the owner's:** the PR is the screen's unit of work.
  That is why Noodle, which merges locally into the main branch, was ruled out.
- **Merge is a button, and only the person's click uses it:** the owner asked for it, to finish a PR
  without leaving the board. It asks once more, because a merge cannot be taken back, and it
  merges only the commit that was on the screen, because the board can be a minute old. No factory,
  agent or timer may call it.
- **Merge always squashes:** the owner wants one commit per PR on `main`, not every step of the work.
  GitHub's own default for the person was a merge commit, so Chiyo does not ask for it.
- **A PR's changes come from GitHub's comparison of two commits:** it is the one way that shows exactly the
  commit that **Merge** uses. `gh pr diff` takes no commit, and the commit may not be on the computer for
  `git diff`. It stops at 300 files, leaves out long patches, and in a very large PR sends the last files
  as `+0 −0`, all without an error. So the screen compares the files and lines that came with what the
  PR says, and tells how much is missing.
- **pstack as the orchestrator:** instead of building one, we use the `autopilot-stack` playbook,
  which stops at "PR verified".
- **CI on Linux, not macOS:** GitHub can run out of macOS machines, and then a job fails without
  ever running. In exchange, CI does not see problems that only happen on macOS: `pnpm check` and
  the real app on a Mac are what cover those.
- **One way to open a session:** a dialog over the board, from the waiting list or from a card. Inside
  the card there is only the width of a column. It also replaced the form for replies.
- **"Verified" is a label plus a commit status:** the label alone outlives new commits, and GitHub
  does not say reliably when a commit was pushed. A commit status belongs to one commit.
- **The factory floor is drawn with SVG and CSS, without a graph library:** the ones that exist draw
  boxes and lines to edit, and a floor at work needs machines, belts and boxes that move. Only what is
  moving is animated, and nothing is when the page is hidden, so that an idle floor costs nothing.
