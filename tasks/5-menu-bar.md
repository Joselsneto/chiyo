# Show in the menu bar how many items are waiting for me

## Goal
An icon in the macOS menu bar with the number of items in "Waiting for you". Clicking it opens
the window.

## Constraints
- Closing the window keeps the app in the menu bar. Quitting is still possible from the menu.
- With the window closed, read less often to save battery.

## Acceptance
- [ ] Measure CPU and memory with the window closed and put the numbers in the PR.
- [ ] Screenshot of the menu bar with and without items.
- [ ] `pnpm check` green.
