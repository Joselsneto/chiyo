# macOS quirks

- An app opened from Finder does not inherit the terminal's PATH. Programs such as `gh` and `claude`
  are only found because `shell.rs` adds their paths.
- Scripts run with bash 3.2 and BSD `sed`. Write plain `sh`, without GNU features.
