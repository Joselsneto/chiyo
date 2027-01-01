#!/bin/sh
# Publishes Chiyo on GitHub: public repository, protected main and the first issues.
set -eu
cd "$(dirname "$0")/.."

name=${1:-chiyo}
gh auth status >/dev/null 2>&1 || {
  echo "Sign in to GitHub first: gh auth login"
  exit 1
}
if git remote get-url origin >/dev/null 2>&1; then
  echo "This repository already has a remote. Nothing was done."
  exit 1
fi
owner=$(gh api user --jq .login)
repo="$owner/$name"

printf 'Create the PUBLIC repository %s, protect main and open the issues? [y/N] ' "$repo"
read -r answer
[ "$answer" = "y" ] || [ "$answer" = "Y" ] || {
  echo "Cancelled."
  exit 1
}

gh repo create "$repo" --public --source . --remote origin \
  --description "See every project and AI agent you run, on one screen."
# The only time main gets a direct push: it does not exist yet.
git push --no-verify -u origin main
gh repo edit "$repo" --delete-branch-on-merge

gh api "repos/$repo/rulesets" --method POST --input scripts/ruleset.json >/dev/null
echo "main protected: changes only land through a PR with green CI."

for file in tasks/*.md; do
  title=$(sed -n 's/^# //p' "$file" | head -n 1)
  sed '1d' "$file" | gh issue create --repo "$repo" --title "$title" --body-file -
done

echo "Done: https://github.com/$repo"
