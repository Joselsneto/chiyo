# Tell a verified PR from one that only has green CI

## Goal
Green CI does not mean another agent has checked the PR. Show "verified" when the PR has the
`verified` label, and have the agent that checks it add that label.

## Constraints
- Verification holds for one commit. A new commit after it drops the "verified" state.
- Whoever wrote the code cannot be the one who verifies it. Record this in CLAUDE.md.

## Acceptance
- [ ] Domain tests: verified, not verified and expired.
- [ ] "Waiting for you" shows the verified ones first.
- [ ] `pnpm check` green.
