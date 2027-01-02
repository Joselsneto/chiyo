# Chiyo

Desktop app (Tauri, React, TypeScript, Rust) that shows, on one screen, the state of several
projects and of the agents working on them. It is built for the repository owner's own use
and published for anyone else who wants it.

## Goals, in order
1. The owner sees within seconds what is waiting for them.
2. It opens fast, stays light and never freezes the machine.
3. It works with any agent provider, not just Claude Code.

When torn between two good options, pick the one that removes code. An idea outside these goals
becomes an issue, not code.

## Map
- `src/domain/`: pure rules (status, GitHub, time). No access to disk, network or screen.
- `src/providers/`: one file per provider. The only place that knows each one's format.
- `src/backend.ts`: the boundary between the screen and the computer. `src/demo.ts` mimics it.
- `src-tauri/src/`: reads files and calls `git`, `gh` and `claude`. It does not decide what things mean.

Chiyo itself only reads other people's projects and sessions, and never writes to them. What it can do
is hand a prompt to the provider's own command line, only when the person sends it, and never with
looser permissions than the person's own. It can also merge a PR on GitHub, only when the person clicks and
confirms, and never past the repository's rules.
No data leaves the computer, apart from the calls to GitHub through `gh`, those prompts, and Claude Code
asking Anthropic how much is left of the person's usage limits.

## Commands
- `pnpm check`: types, lint, tests, build and Rust. The same thing CI runs.
- `pnpm app`: opens the real app.
- `pnpm dev`: opens the screen in the browser with sample data (http://localhost:1420).

A new worktree starts without dependencies: run `pnpm install` in it before anything else.

## Delivery
- Code, comments, interface text, docs, commits, issues and PRs are written in English.
- Never commit or push directly to `main`. All work goes on its own branch and becomes a PR.
- One PR = one change. Only stack PRs when one depends on the other.
- Link the PR to its issue with `Closes #N` and fill in the description template.
- Changed the screen? Put a screenshot in the PR.
- Never merge. Stop when the PR is verified and CI is green.
- Whoever wrote the code cannot verify it: another agent, without the author's conversation, does.
  If the PR passes, that agent runs `scripts/verified.sh <PR> <commit it checked>`.
- If the code changes after verification, verify it again. The "verified" state holds for one commit.
- A rule that a test, type or lint can enforce becomes a test, type or lint, not text here.

## Memory
`punk-records/` keeps what has already been learned. Read the notes on a subject before touching it.
Before opening the PR, if you were corrected or found out something that cost time, use the
`punk-records` skill.
