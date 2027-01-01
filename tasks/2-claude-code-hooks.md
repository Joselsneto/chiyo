# Know right away when an agent asks for permission

## Goal
Today Chiyo guesses from 10 minutes of silence. Use Claude Code hooks
(https://code.claude.com/docs/en/hooks) to know right away when an agent asks for permission,
finishes or goes back to work.

## Constraints
- Install the hooks only when the person asks, keep the ones they already have, and offer a way
  to undo it.
- The hook can never delay or break a session, even with Chiyo closed.
- Without the hooks installed, everything keeps working as it does today.

## Acceptance
- [ ] Tests for installing, reinstalling and uninstalling over an already populated settings.json.
- [ ] A permission request in a real session shows up within 5 seconds.
- [ ] `pnpm check` green.
