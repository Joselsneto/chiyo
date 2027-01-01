# macOS quirks

- An app opened from Finder does not inherit the terminal's PATH. Homebrew programs, such as `gh`,
  are only found because `shell.rs` adds their paths.
- Scripts run with bash 3.2 and BSD `sed`. Write plain `sh`, without GNU features.
