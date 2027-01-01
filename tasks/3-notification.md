# Notify me when something starts waiting for me

## Goal
A macOS notification when a new item enters "Waiting for you".

## Constraints
- One notification per item. Do not repeat it on every read or when the app opens.
- Several items at once become a single notification.
- It can be turned off.

## Acceptance
- [ ] Test for the domain rule that decides what is new between two reads.
- [ ] Screenshot of the notification on macOS.
- [ ] `pnpm check` green.
