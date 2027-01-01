# Dismiss a session I have already seen

## Goal
Every session that finishes stays in "Waiting for you" for 24 hours, even after it has been read.
Provide a way to say "seen it" and take the row out of there.

## Constraints
- The session shows up again if it has new activity after being dismissed.
- PRs cannot be dismissed: they leave when they are resolved.
- The choice survives closing and reopening the app.
- Write nothing to Claude Code's files.

## Acceptance
- [ ] Domain test: a dismissed session disappears, and comes back with new activity.
- [ ] Screenshot of the screen before and after.
- [ ] `pnpm check` green.
