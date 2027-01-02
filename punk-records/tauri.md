# Tauri quirks

- A large answer from a command freezes the screen while it arrives, even when the command is
  `async`: 24 MB took 1.3 s, and understanding those same lines took 0.1 s. Deliver it in pieces.
  One session at a time, the longest freeze was 11 ms.
- Tests and `pnpm dev` do not show this. Measure in the real app.
