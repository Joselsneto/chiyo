# Chiyo

See every project and AI agent you run, on one screen.

A lightweight desktop app that brings together the GitHub PRs and the Claude Code and Codex sessions
of all your projects, with whatever is waiting for you at the top, and lets you start and answer Claude
Code sessions. Everything is read on your own computer.

## Getting started

```sh
./scripts/setup.sh    # checks the tools and installs the dependencies
pnpm app              # opens the app (the first time takes a few minutes)
```

Click **Add project** and choose a repository's folder. PRs show up if you have already signed in
to GitHub with `gh auth login`.

To publish it on your own GitHub, with `main` protected and the first issues opened:

```sh
./scripts/github.sh
```

To install it as a regular app, run `pnpm build:app` and drag
`src-tauri/target/release/bundle/macos/Chiyo.app` to Applications.

## What each status means

| Status | When |
|---|---|
| Waiting for you | PR with green CI or no CI, agent with a question, asking for permission or that has finished |
| Has a problem | CI failed, conflict, or agent that went quiet before finishing |
| Working | Agent active or CI running |
| Idle | Nothing open, and no session in the last 24 hours |

A PR that another agent has checked says **Verified** and comes first. Chiyo looks for two things on
GitHub: the `verified` label on the PR, and a commit status also called `verified`, which a new commit
leaves behind. `scripts/verified.sh <PR> <commit>` adds both, and works in any repository's folder.

**Changes**, on a PR that waits for you, shows the files it changes, and the lines of each one that you
open. It shows the commit that **Merge** would merge, and says so if a newer one arrives meanwhile.
GitHub sends at most 300 files, and not every line of very long changes: Chiyo says how much is missing,
and **Open PR** has the rest.

**Merge**, on a PR that waits for you, asks once more and then squashes it into one commit on
GitHub. It merges the commit Chiyo showed you: if there is a newer one, GitHub refuses.
The repository's rules still apply, and the branches on your computer stay as they are.

**Dismiss** takes a session you have already seen off the board until it has new activity.

Click a project's card to expand it and see every session that is running or ran there, including
dismissed ones. It goes back to the 50 most recent sessions of each agent, and says so when there
are older ones. Sessions from a deleted worktree are included if it was in the project's
`.claude/worktrees`, where Claude Code creates them.

On macOS, the menu bar shows how many items are waiting for you. Closing the window keeps Chiyo there,
reading less often: click the icon to open it again, or right-click it to quit.

A notification tells you when something new starts waiting for you: one per item, or a single one for
several at once. **Notifications**, at the top, turns them off. The first time, macOS asks whether
Chiyo may send them.

Under the title is how much is left of each usage limit of your Claude plan, and when it renews. Chiyo asks
Claude Code for it every 5 minutes while the window is visible, on **Refresh**, and after you send or merge something. It spends none of the
limit. Nothing shows up if Claude Code does not say, such as when you use it with an API key.

## Starting and answering sessions

**New session**, on a project's card, hands what you write to `claude --bg` in that project's
folder. The agent keeps working even if you close Chiyo, and shows up on the board like any other.

- It runs with the permissions you already set for Claude Code. When it asks for one you have not
  given, use **Copy command** and answer it in the terminal.
- **Model** and **Effort** apply to that session only, and the next one starts from the same choice.
  **Default** leaves it to your Claude Code settings.
- In a git repository, Claude Code makes its changes in a separate worktree, not in your copy.
- The first time in a folder, run `claude` there once and accept the trust prompt.

**Open**, or a click on any session in a project's card, shows its conversation from where it stopped:
what you asked, what the agent answered and, in short form, what it did. What you write below goes on in
the same conversation, and the answer shows up there.

When a session cannot be continued from Chiyo, you can still read it, and the reason takes the place of
the field:

- It is open in a terminal or in another app. That window would not notice your prompt, and the
  conversation would split in two.
- Claude Code did not record the question it is asking. The agent would not remember what your answer
  was about, so answer it in the terminal.
- The folder it worked in was deleted.
- It is a Codex session.

Answering a permission request with text cancels that action. Only the terminal can allow it.

Texts longer than 12,000 characters are cut, and the screen says so.

Chiyo itself never changes a project's files or a session's.

## A factory of agents in each project

Each project can have its own agents, connected by belts. You give the factory a task, each agent does
its part, and its result goes to the next one.

- **The run starts with your click, from the backlog you started, or at the time you set, and the belts
  you drew send the other prompts.** Each agent is a normal Claude Code session, with the permissions you already set, and you can open and answer it.
- A belt can always carry, or only for one outcome, such as `approved` or `changes`. The agent is asked
  to say which. If it does not, you choose.
- An agent with several results on the way waits for all of them. Branches work at the same time.
- An agent works at most 3 times in a run by itself. Then the run stops and asks you.
- All of them together work at most 20 times. Then no other starts, the ones at work finish, and one
  agent asks you for all the others. If you go on, they can work 20 more times.
- An agent can also wait for your approval before its result moves on.
- A usage limit pauses the run, and no other agent starts. About a minute after the limit ends, Chiyo
  continues the conversations it stopped, where they were. No other failure is tried again by itself.
- The work goes from agent to agent in the same worktree when there is one line to follow. Branches get
  one worktree each. Agents are told to commit there, and not to push unless your instructions say so.
- Once the next agent is at work with its result, an agent's session is stopped, which gives its memory
  back. You can still open it and go on with the conversation. The ones whose result went to nobody
  else, such as the last one, stay, and so do the ones you talked with. A terminal where you had it open
  with `claude attach` closes it, and says how to come back.
- With Chiyo closed, the agents at work finish, but no other starts until you open it again.

Chiyo keeps each factory, with its last 10 runs, in a file of its own, in its settings folder.

**Factory**, on a project's card, opens its floor. Each machine is an agent, and the box is the work: it
stops on the machine that has it.

- An empty factory starts with one click on a ready line: **Build and review**, **Fix a bug**, or **Review
  from three sides**, which changes nothing. All of it can be changed.
- **+**, on a machine, adds the next agent. It is blank, or **Start from** makes it one of the ready
  ones, such as a Test writer. Drag **+** to another machine, or to **Results out**, to connect them.
  Drag a machine to move it.
- Click a machine to change its name, what it does, its model, and where its result goes, and for which
  outcome. All of it, connecting and moving too, also works with the keyboard.
- Write a task and click **Run**. A machine that needs you raises a sign, and a line above the floor
  takes you to it: look at a result, choose where it goes, or try again. To have something changed
  first, answer in its conversation.
- At the end, **See the result** opens what left the factory, and Chiyo says which branch has the work.
- **Backlog**, above the floor, takes as many tasks as you want, also during a run. **Start the backlog**
  once, and when a task ends the next one starts by itself.
  - One task at a time, each one from the start of the factory. It does not wait for the PR of the one
    before to be merged.
  - A task that waits for you, or has a problem, holds the ones after it. So does a usage limit.
  - **Pause the backlog** lets the task going on end. Stopping a task also pauses it.
  - The result of each task waits for you on the board, among the last 10 runs.
  - A factory that is still going through its backlog skips its start at a set time.
- **Start every day at a set time**, above the floor, gives the factory the same task every day without a
  click, until you turn it off.
  - It goes by the computer's clock, and never starts twice on the same day, even if you change the time.
  - Chiyo has to be open, with the project on the board, and the computer awake. More than 2 minutes late,
    it does not start. The same if the last task did not end, or waits for you or for a usage limit.
  - For a day, the project's card says what started by itself, or why it did not.
  - To look before anything changes, have the first agent show you its result before it moves on.
- **What was done** shows the tokens that each agent spent until its result, and the whole run. It counts
  what they, and the agents they called, read for the first time and wrote. At each step they also read
  the conversation again from a cache. That is many times more and is left out. Chiyo only shows what
  Claude Code recorded. **At least** means that some of it is not known, such as what an agent without a
  result spent.
- **Talk to it alone**, on any agent, starts a conversation with its instructions, outside the run.

During a run the floor shows the factory it started with. What you change then is for the next one.

## Running the factory

The work is done by [pstack](https://github.com/cursor/plugins/tree/main/pstack), which is already
enabled in this repository. The first time, open `claude` in this folder, accept the plugin and run
`/pstack:setup-pstack` with the `small` budget. Then:

```
/pstack:poteto-mode Use the autopilot-stack playbook on issues #1 and #6, with one agent per issue,
each in its own worktree. Follow CLAUDE.md. Open one PR per issue, do not merge, and stop when
they are verified and CI is green.
```

Start with two issues at a time, to get a feel for cost and quality before scaling up.

## Credits

The memory in `punk-records/` is inspired by
[brainmaxxing](https://github.com/poteto/brainmaxxing), by Lauren Tan (MIT).
