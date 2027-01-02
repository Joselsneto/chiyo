# macOS quirks

- An app opened from Finder does not inherit the terminal's PATH. Programs such as `gh` and `claude`
  are only found because `shell.rs` adds their paths.
- An interactive zsh (`zsh -ic`) takes over the terminal of whoever runs it and does not give it
  back. Use `zsh +m -ic`.
- Scripts run with bash 3.2 and BSD `sed`. Write plain `sh`, without GNU features.
- A page in a hidden window gets suspended by the system, unless `backgroundThrottling` is set in
  `tauri.conf.json`. `document.visibilityState` is also `hidden` when other windows cover it.
- Agents usually cannot capture the screen or click (`screencapture` and `osascript` are denied). To
  test the real app, make a throwaway build with another `identifier` that drives its own window.
- Hiding a window in full screen leaves a black screen. Leave full screen first and hide it only
  after the animation: hidden earlier, macOS shows it again.
- To see whether macOS got a notification, look for the app's identifier in `log show`, in the
  `usernoted` process. Until the person allows them, it accepts notifications and shows none.
- For sessions that change state on demand, open the app with `CLAUDE_CONFIG_DIR` set to a folder with
  made-up session files.
