#!/bin/sh
# Marks a PR as verified at one commit. For the agent that checked it, never the one that wrote it.
# The label says that it was verified, and the commit status says at which commit.
set -eu

[ $# -eq 2 ] || {
  echo "Usage: verified.sh <PR number> <full hash of the commit you checked>" >&2
  exit 1
}
pr=$1
commit=$2

head=$(gh pr view "$pr" --json headRefOid --jq .headRefOid)
[ "$head" = "$commit" ] || {
  echo "PR #$pr is now at $head, not at the commit you checked. Verify it again." >&2
  exit 1
}

gh api "repos/{owner}/{repo}/statuses/$commit" --method POST --silent \
  -f state=success -f context=verified -f description="Checked by another agent"
gh label list --search verified --json name --jq '.[].name' | grep -qx verified ||
  gh label create verified --color 1d6f5c --description "Another agent checked this PR"
gh pr edit "$pr" --add-label verified >/dev/null
echo "PR #$pr is verified at $commit."
