#!/bin/sh
# Gets the computer ready to run Chiyo. Safe to run as many times as you like.
set -eu
cd "$(dirname "$0")/.."

missing=0
need() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Missing $1. Install it with: $2"
    missing=1
  fi
}

need git "xcode-select --install"
need cargo "curl https://sh.rustup.rs -sSf | sh"
need node "brew install node"
need pnpm "brew install pnpm"
need gh "brew install gh"
need claude "https://code.claude.com/docs"
if [ "$(uname)" = "Darwin" ] && ! xcode-select -p >/dev/null 2>&1; then
  echo "Missing Apple's developer tools. Install them with: xcode-select --install"
  missing=1
fi
if [ "$missing" -eq 1 ]; then
  echo "Install what is missing and run this again."
  exit 1
fi

pnpm install

if [ ! -d .git ]; then
  git init -q -b main
  git add -A
  git commit -q -m "chore: initial commit"
  echo "Git repository created, with the first commit."
fi
git config core.hooksPath .githooks

echo "Done. Open the app with: pnpm app"
